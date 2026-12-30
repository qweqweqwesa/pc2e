import { equalSnapshotValue } from "../lib/snapshot-equality.ts";
import type { SyncRecord } from "./repository";
import { syncErrorCode, retryableSyncError, syncErrorMessage } from "./sync-errors.ts";
export interface SyncLocal {
  pending(): Promise<SyncRecord[]>;
  receive(item: SyncRecord): Promise<void>;
  acknowledge(item: SyncRecord): Promise<void>;
  conflicts(): Promise<SyncRecord[]>;
}
export interface SyncRemote {
  watch(
    onRecord: (item: SyncRecord) => void,
    onReady: (ready?: boolean) => void,
    onError: (error: unknown) => void,
  ): () => void;
  blocked?(item: SyncRecord): boolean;
  // A false result leaves acknowledgement to the confirmed server listener.
  send(item: SyncRecord, canSend: () => boolean): Promise<void | false>;
}
export interface SyncState {
  running: boolean;
  ready: boolean;
  pending: number;
  pendingNotes?: number;
  conflictingNotes?: number;
  conflicts: number;
  error: string;
  retryAt: number;
}
export interface SyncScheduler {
  now(): number;
  schedule(callback: () => void, delay: number): () => void;
}
const scheduler: SyncScheduler = {
  now: () => Date.now(),
  schedule(callback, delay) {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
};
const retryDelay = (attempt: number) => Math.min(60_000, 2_000 * 2 ** Math.min(attempt, 5));
const recordVersionKey = (item: SyncRecord) => JSON.stringify([item.kind, item.id, item.version]);
export class SyncEngine {
  private alive = false;
  private ready = false;
  private chain = Promise.resolve();
  private unsubscribe = () => {};
  private sent = new Map<string, SyncRecord>();
  private recentAttempts = new Set<string>();
  private failedSends = new Map<string, { message: string; attempts: number; retryAt: number | null }>();
  private incomingRevision = 0;
  state: SyncState = {
    running: false,
    ready: false,
    pending: 0,
    conflicts: 0,
    error: "",
    retryAt: 0,
  };
  private local: SyncLocal;
  private remote: SyncRemote;
  private onState: (s: SyncState) => void;
  private reconnectAttempt = 0;
  private cancelRetry: (() => void) | undefined;
  private clock: SyncScheduler;
  private started = false;
  private watchEpoch = 0;
  private readinessEpoch = 0;
  private reconnecting = false;
  constructor(
    local: SyncLocal,
    remote: SyncRemote,
    onState: (s: SyncState) => void,
    clock: SyncScheduler = scheduler,
  ) {
    this.local = local;
    this.remote = remote;
    this.onState = onState;
    this.clock = clock;
  }
  private update(patch: Partial<SyncState>) {
    const next = { ...this.state, ...patch };
    if (Object.keys(next).every(key => next[key as keyof SyncState] === this.state[key as keyof SyncState])) return;
    this.state = next;
    this.onState(this.state);
  }
  private enqueue(job: () => Promise<void>) {
    this.chain = this.chain
      .then(async () => {
        if (this.alive) await job();
      })
      .catch((e) => {
        if (this.alive) this.update({ error: String(e) });
      });
    return this.chain;
  }
  start() {
    if (this.started) return;
    this.started = true;
    this.alive = true;
    this.update({ running: true, error: "" });
    void this.enqueue(() => this.stats());
    this.connect();
  }
  private connect() {
    if (!this.alive) return;
    this.reconnecting = false;
    const epoch = ++this.watchEpoch;
    const valid = () => this.alive && epoch === this.watchEpoch;
    let unsubscribe: () => void;
    try {
      unsubscribe = this.remote.watch(
        (item) => {
          if (!valid()) return;
          // Echoes for this upload pass do not interrupt the pass.
          if (!this.recentAttempts.has(recordVersionKey(item))) this.incomingRevision++;
          void this.enqueue(async () => {
            if (!valid()) return;
            try {
              const key = recordVersionKey(item);
              const sent = this.sent.get(key);
              if (sent && sent.deleted === item.deleted && equalSnapshotValue(sent.deleted ? {id:sent.id}:sent.data,item.data)) {
                await this.local.acknowledge(sent);
                this.sent.delete(key);
              }
              if (valid()) {
                await this.local.receive(item);
                if (valid() && this.failedSends.size) void this.wake();
              }
            } catch (error) {
              if (!valid()) return;
              this.update({ error: `서버에서 받은 기록을 기기에 저장하지 못했습니다. 다시 시도하세요. (${syncErrorMessage(error)})` });
              this.stop();
            }
          });
          this.queueStats();
        },
        (ready = true) => {
          if (!valid()) return;
          if (this.ready === ready) return;
          this.ready = ready;
          ++this.readinessEpoch;
          this.clearRetry();
          this.update({ ready });
          if (ready) {
            this.reconnectAttempt = 0;
            this.failedSends.clear();
            void this.wake();
          }
        },
        (error) => {
          if (valid()) this.watchFailed(error);
        },
      );
    } catch (error) {
      if (valid()) this.watchFailed(error);
      return;
    }
    if (valid()) this.unsubscribe = unsubscribe;
    else unsubscribe();
  }
  private watchFailed(error: unknown) {
    this.update({ error: syncErrorMessage(error) });
    if (!retryableSyncError(error)) { this.stop(); return; }
    ++this.watchEpoch;
    this.unsubscribe();
    this.unsubscribe = () => {};
    this.ready = false;
    this.reconnecting = true;
    this.update({ ready: false });
    this.clearRetry();
    this.scheduleReconnect();
  }
  stop() {
    if (!this.alive) return;
    this.alive = false;
    ++this.watchEpoch;
    this.reconnecting = false;
    this.ready = false;
    this.clearRetry();
    this.sent.clear();
    this.recentAttempts.clear();
    this.failedSends.clear();
    this.unsubscribe();
    this.update({ running: false, ready: false });
  }
  async idle() {
    for (;;) {
      const current = this.chain;
      await current;
      await Promise.resolve();
      if (current === this.chain && !this.wakeScheduled) return;
    }
  }
  private statsQueued = false;
  private queueStats() {
    if (this.statsQueued) return;
    this.statsQueued = true;
    queueMicrotask(() => {
      if (!this.alive) {this.statsQueued=false;return;}
      void this.enqueue(async () => {this.statsQueued=false;await this.stats();});
    });
  }
  private async stats() {
    const [pending, conflicts] = await Promise.all([
      this.local.pending(),
      this.local.conflicts(),
    ]);
    if (this.alive)
      this.update({pending:pending.length, conflicts:conflicts.length,
        pendingNotes:pending.filter(x=>x.kind==="note").length,
        conflictingNotes:conflicts.filter(x=>x.kind==="note").length});
  }
  private wakeScheduled = false;
  private wakeAgain = false;
  retry(): Promise<void> {
    if (!this.alive) return Promise.resolve();
    this.clearRetry();
    this.failedSends.clear();
    if (this.reconnecting) this.connect();
    return this.wake();
  }
  wake(): Promise<void> {
    if (!this.alive) return Promise.resolve();
    // A local DB notification must not cancel a failed listener's recovery timer.
    if (this.reconnecting) return this.enqueue(() => this.stats());
    this.wakeAgain = true;
    if (this.wakeScheduled) return this.chain;
    this.wakeScheduled = true;
    const result = this.enqueue(async () => {
      this.wakeAgain = false;
      await this.pass();
    });
    void result.finally(() => {
      this.wakeScheduled = false;
      if (this.wakeAgain && this.alive) void this.wake();
    });
    return result;
  }
  private async pass() {
    if (!this.ready) {
      await this.stats();
      return;
    }
    const watchEpoch = this.watchEpoch;
    const readinessEpoch = this.readinessEpoch;
    const canSend = () => this.alive && this.ready &&
      this.watchEpoch === watchEpoch && this.readinessEpoch === readinessEpoch;
    const receiveRevision = this.incomingRevision;
    const items = prioritizeNotes(await this.local.pending());
    if (!canSend()) return;
    const pendingKeys = new Set(items.map(recordVersionKey));
    for (const key of this.failedSends.keys()) {
      if (!pendingKeys.has(key)) this.failedSends.delete(key);
    }
    for (const item of items) {
      if (!canSend()) return;
      if (this.incomingRevision !== receiveRevision) {
        // Apply queued server records before loading the next outgoing batch.
        this.wakeAgain = true;
        break;
      }
      if (this.remote.blocked?.(item)) continue;
      const key = recordVersionKey(item);
      const failure = this.failedSends.get(key);
      if (failure && (failure.retryAt === null || failure.retryAt > this.clock.now())) continue;
      try {
        for (const [sentKey, old] of this.sent) {
          if (old.kind === item.kind && old.id === item.id)
            this.sent.delete(sentKey);
        }
        this.sent.set(key, item);
        this.recentAttempts.add(key);
        if (this.recentAttempts.size > 128) {
          const [oldest] = this.recentAttempts;
          this.recentAttempts.delete(oldest);
        }
        const sent = await this.remote.send(item, canSend);
        if (!canSend()) return;
        if (sent !== false) await this.local.acknowledge(item);
        this.sent.delete(key);
        this.failedSends.delete(key);
      } catch (e) {
        if (!canSend()) return;
        if(syncErrorCode(e)==="resource-exhausted"){
          this.update({error:syncErrorMessage(e)});
          this.stop();
          return;
        }
        const attempts = failure?.attempts ?? 0;
        this.failedSends.set(key, {
          message: `${item.kind}/${item.id}: ${syncErrorMessage(e)}`,
          attempts: attempts + 1,
          retryAt: retryableSyncError(e) ? this.clock.now() + retryDelay(attempts) : null,
        });
      }
    }
    if (!canSend()) return;
    await this.stats();
    if (!canSend()) return;
    this.update({ error: [...this.failedSends.values()].map(failure => failure.message).join("\n") });
    this.scheduleUploadRetry();
  }
  private clearRetry() {
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    if (this.state.retryAt) this.update({ retryAt: 0 });
  }
  private scheduleUploadRetry() {
    let next = Infinity;
    for (const { retryAt } of this.failedSends.values()) {
      if (retryAt !== null) next = Math.min(next, retryAt);
    }
    if (next === this.state.retryAt && this.cancelRetry) return;
    this.clearRetry();
    if (next === Infinity) return;
    this.update({ retryAt: next });
    this.cancelRetry = this.clock.schedule(() => {
      this.cancelRetry = undefined;
      if (!this.alive) return;
      this.update({ retryAt: 0 });
      void this.wake();
    }, Math.max(0, next - this.clock.now()));
  }
  private scheduleReconnect() {
    if (!this.alive) return;
    const delay = retryDelay(this.reconnectAttempt++);
    this.update({ retryAt: this.clock.now() + delay });
    this.cancelRetry = this.clock.schedule(() => {
      this.cancelRetry = undefined;
      if (!this.alive) return;
      this.update({ retryAt: 0 });
      this.connect();
    }, delay);
  }
}

// Start each snapshot with a note. Interleave other records to avoid starving
// calendars and journals during bulk imports. Keep each queue in input order.
export function prioritizeNotes(items:SyncRecord[]) {
  const notes=items.filter(item=>item.kind==="note");
  if(!notes.length||notes.length===items.length)return items;
  const other=items.filter(item=>item.kind!=="note");
  const ordered:SyncRecord[]=[];
  for(let i=0;i<Math.max(notes.length,other.length);i++){
    if(i<notes.length)ordered.push(notes[i]);
    if(i<other.length)ordered.push(other[i]);
  }
  return ordered;
}
