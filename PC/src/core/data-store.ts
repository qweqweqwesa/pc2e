import { equalSnapshotValue, reuseSnapshot } from "../lib/snapshot-equality";
import { journalStamp, nextJournalTime } from "../lib/journal";
import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { isDesktop } from "../lib/desktop";
import { repository, type JournalSelectionAction, type RecordKind, type StoredRecord } from "./repository";

type Data = { id: string; [key: string]: unknown };
type Operation = {
  type: "create" | "patch" | "remove";
  id: string;
  data?: Data;
  patch?: Partial<Data>;
  expected?: Partial<Data>;
  revision?: number;
  force?: boolean;
};
const kinds = [
  "note",
  "event",
  "journal",
  "bookmark",
  "note_folder",
  "note_settings",
] as const;
const stores = new Map<RecordKind, Collection>();
type WorkspaceKind = typeof kinds[number];
type Workspace = Record<WorkspaceKind,{records:StoredRecord<Data>[];draft:Operation[]}>;
const changedWhileLoading=new Set<RecordKind>();
function checkDraft(ops:Operation[]) {
  if (!Array.isArray(ops) || ops.some(op=>!op ||
    !["create","patch","remove"].includes(op.type) ||
    typeof op.id!=="string" || !op.id ||
    (op.type==="create" && op.data?.id!==op.id) ||
    (op.type==="patch" && (!op.patch || !op.expected)))) {
    throw new Error("복구 초안 형식 오류");
  }
  for (const op of ops) delete op.force;
}
const statusListeners = new Set<() => void>();
let externalWork = 0;
export function beginExternalWrite() {
  externalWork++;
  report();
  let done = false;
  return () => {
    if (!done) {
      done = true;
      externalWork--;
      report();
    }
  };
}
let status = { ready: false, error: "", pending: 0, epoch: "preview" };
let sessionError = "";
let announcedStatus = status;
function notifyStatus() {
  if (
    status.ready === announcedStatus.ready &&
    status.error === announcedStatus.error &&
    status.pending === announcedStatus.pending &&
    status.epoch === announcedStatus.epoch
  ) {
    status = announcedStatus;
    return;
  }
  announcedStatus = status;
  statusListeners.forEach((fn) => fn());
}
export const getDataStatus = () => status;
export function subscribeDataStatus(fn: () => void) {
  statusListeners.add(fn);
  return () => {
    statusListeners.delete(fn);
  };
}
function report() {
  status = {
    ...status,
    pending:
      externalWork +
      [...stores.values()].reduce(
        (sum, store) => sum + store.pending.length,
        0,
      ),
    error: sessionError || [...stores.values()]
      .map((s) => s.error)
      .filter(Boolean)
      .join("\n"),
  };
  notifyStatus();
}
export function useDataStatus() {
  return useSyncExternalStore(subscribeDataStatus, getDataStatus);
}
export class Collection {
  kind: RecordKind;
  records = new Map<string, StoredRecord<Data>>();
  pending: Operation[] = [];
  items: Data[] = [];
  error = "";
  private running = false;
  private version = 0;
  private reloadRequested = false;
  private listeners = new Set<() => void>();
  constructor(kind: RecordKind) {
    this.kind = kind;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.items;
  private publish() {
    const view = new Map([...this.records].map(([id, r]) => [id, r.data]));
    for (const op of this.pending) {
      if (op.type === "create") view.set(op.id, op.data!);
      if (op.type === "patch" && view.has(op.id))
        view.set(op.id, { ...view.get(op.id)!, ...op.patch });
      if (op.type === "remove") view.delete(op.id);
    }
    const next = reuseSnapshot(this.items, [...view.values()]);
    if (next !== this.items) {
      this.items = next;
      this.listeners.forEach((fn) => fn());
    }
    report();
  }
  async load() {
    if (this.running) {
      this.reloadRequested = true;
      return;
    }
    const version = ++this.version;
    const records = await repository.list<Data>(this.kind);
    if (version !== this.version) return;
    if (this.running) {
      this.reloadRequested = true;
      return;
    }
    this.install(records);
  }
  install(records:StoredRecord<Data>[],draft:Operation[] = []) {
    this.records = new Map(
      records.map((record) => {
        const previous = this.records.get(record.id);
        return [
          record.id,
          previous && equalSnapshotValue(previous.data, record.data)
            ? { ...record, data: previous.data }
            : record,
        ];
      }),
    );
    if (draft.length) this.restore(draft);
    else this.publish();
  }
  clear() {
    this.contextVersion++;
    this.version++;
    this.reloadRequested = false;
    this.records.clear();
    this.pending = [];
    this.error = "";
    this.publish();
  }
  create<T extends { id: string }>(value: T) {
    this.enqueue({
      type: "create",
      id: value.id,
      data: (this.kind === "journal"
        ? journalStamp(
            value,
            undefined,
            nextJournalTime(this.items as { orderKey?: string }[]),
          )
        : value) as Data,
    });
  }
  patch(id: string, patch: object, base?: object) {
    const current = this.items.find((r) => r.id === id);
    if (current) this.enqueue(this.patchOperation(id, patch, current, base));
  }
  patchMany(rows: { id: string; patch: object; base: object }[]) {
    const current = new Map(this.items.map((item) => [item.id, item]));
    const operations = rows.map(({ id, patch, base }) => {
      const item = current.get(id);
      if (!item) throw Error("항목이 변경되었습니다. 목록에서 다시 선택하세요.");
      const operation = this.patchOperation(id, patch, item, base);
      if (Object.entries(operation.expected ?? {}).some(([key, value]) =>
        JSON.stringify(item[key] ?? null) !== JSON.stringify(value)))
        throw Error("항목이 변경되었습니다. 목록에서 다시 선택하세요.");
      return operation;
    });
    if (operations.length) this.enqueue(...operations);
  }
  private patchOperation(id: string, patch: object, current: Data, base?: object): Operation {
    if (this.kind === "journal") {
      const stamped = journalStamp(
        { ...current, ...patch },
        (base ?? current) as Data,
      );
      patch = Object.fromEntries(
        Object.entries(stamped).filter(
          ([k, v]) =>
            JSON.stringify(v) !== JSON.stringify((current as Data)[k]),
        ),
      );
    }
    const expected = Object.fromEntries(
      Object.keys(patch).map((key) => [
        key,
        ((base ?? current) as Record<string, unknown>)[key] ?? null,
      ]),
    );
    return { type: "patch", id, patch: patch as Partial<Data>, expected };
  }
  remove(id: string) {
    const operation = this.removal(id, this.items.find((item) => item.id === id));
    if (operation) this.enqueue(operation);
  }
  removeMany(baselines: { id: string }[]) {
    const current = new Map(this.items.map((item) => [item.id, item]));
    const operations = baselines.map((expected) => {
      const item = current.get(expected.id);
      if (!item || !equalSnapshotValue(item, expected))
        throw Error("삭제할 내용이 변경되었습니다. 목록에서 다시 선택하세요.");
      const operation = this.removal(item.id, item);
      if (!operation) throw Error("삭제할 항목을 찾을 수 없습니다.");
      return operation;
    });
    if (operations.length) this.enqueue(...operations);
  }
  private removal(id: string, expected?: Data): Operation | undefined {
    const current = this.records.get(id);
    const queued = this.pending.some((op) => op.id === id);
    if (current || queued) return { type: "remove", id,
      revision: queued ? undefined : current?.revision, expected };
  }
  private enqueue(...operations: Operation[]) {
    const context=this.contextVersion;
    this.pending.push(...structuredClone(operations));
    this.publish();
    if (this.error)
      void this.persistDraft(repository.session().epoch).catch((e) => {
        if (context !== this.contextVersion) return;
        this.error = String(e);
        this.publish();
      });
    else void this.pump();
  }
  private contextVersion = 0;
  async waitIdle() {
    while (this.running)
      await new Promise((resolve) => setTimeout(resolve, 10));
    await this.draftWrites.catch(() => {});
  }
  restore(ops: Operation[]) {
    this.pending = ops;
    this.error =
      "이 계정의 미저장 내용이 있습니다. 확인 후 저장 다시 시도를 선택하세요.";
    this.publish();
  }
  async recoverDraft() {
    if (!isDesktop || this.pending.length) return;
    const context=this.contextVersion;
    const ops = await invoke<Operation[]>("core_draft", {
      kind: this.kind,
      session: repository.session().epoch,
    });
    if (context !== this.contextVersion || this.pending.length) return;
    checkDraft(ops);
    if (ops.length) this.restore(ops);
  }
  private draftWrites: Promise<unknown> = Promise.resolve();
  private persistDraft(session: string): Promise<unknown> {
    if (!isDesktop) return Promise.resolve();
    const operations = JSON.parse(JSON.stringify(this.pending));
    this.draftWrites = this.draftWrites
      .catch(() => {})
      .then(() =>
        invoke("core_draft", { kind: this.kind, session, operations }),
      );
    return this.draftWrites;
  }
  private async pump() {
    if (this.running || this.error) return;
    this.running = true;
    const context = this.contextVersion;
    const session = repository.session().epoch;
    try {
      while (this.pending.length && context === this.contextVersion) {
        const op = this.pending[0];
        try {
          await this.persistDraft(session);
          if (context !== this.contextVersion) break;
          let result: StoredRecord<Data> | undefined;
          if (op.type === "remove") {
            const current = this.records.get(op.id);
            if (current) {
              if (
                op.revision === undefined &&
                (!op.expected ||
                  Object.entries(op.expected).some(
                    ([key, value]) =>
                      JSON.stringify(current.data[key] ?? null) !==
                      JSON.stringify(value ?? null),
                  ))
              )
                throw new Error(
                  "삭제할 내용이 변경되었습니다. 원본을 확인해 주세요.",
                );
              await repository.remove(
                this.kind,
                op.id,
                op.revision ?? current.revision,
              );
            }
          } else
            result =
              op.type === "create"
                ? await repository.put(this.kind, op.data!, 0)
                : await repository.patch<Data>(
                    this.kind,
                    op.id,
                    op.patch!,
                    op.expected!,
                  );
          if (context !== this.contextVersion) break;
          if (result) this.records.set(op.id, result);
          else this.records.delete(op.id);
          this.version++;
          this.pending.shift();
          this.publish();
          await this.persistDraft(session);
        } catch (error) {
          if (context === this.contextVersion) {
            this.error = String(error);
            this.publish();
            // Edits may have arrived while the failed write was in flight.
            // Persist the latest queue, not only the pre-write snapshot.
            try {
              await this.persistDraft(session);
            } catch (draftError) {
              if (context === this.contextVersion) {
                this.error +=
                  "\n미저장 초안도 보관하지 못했습니다: " + String(draftError);
                this.publish();
              }
            }
          }
          break;
        }
      }
    } finally {
      this.running = false;
      report();
    }
    if (this.reloadRequested && context === this.contextVersion) {
      this.reloadRequested = false;
      await this.load().catch((e) => {
        if (context !== this.contextVersion) return;
        this.error = String(e);
        report();
      });
    }
  }
  async retry() {
    const context = this.contextVersion;
    await this.waitIdle();
    if (context !== this.contextVersion) return;
    await this.load();
    if (context !== this.contextVersion) return;
    this.error = "";
    // Preserve original compare conditions; retries must not overwrite another writer.
    for (const op of this.pending) {
      const current = this.records.get(op.id);
      if (
        op.type === "create" &&
        current &&
        JSON.stringify(current.data) === JSON.stringify(op.data)
      )
        ((op.type = "patch"), (op.patch = {}), (op.expected = {}));
    }
    this.publish();
    await this.pump();
  }
}
export function collectionStore(kind: RecordKind) {
  let store = stores.get(kind);
  if (!store) {
    store = new Collection(kind);
    stores.set(kind, store);
  }
  return store;
}
export function useRecordList<T extends { id: string }>(kind: RecordKind) {
  const store = collectionStore(kind);
  const items = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
  ) as unknown as T[];
  const save = (next: T[]) => {
    for (const old of items)
      if (!next.some((v) => v.id === old.id)) store.remove(old.id);
    for (const value of next) {
      const old = items.find((v) => v.id === value.id);
      if (!old) store.create(value);
      else {
        const changes = Object.fromEntries(
          Object.entries(value).filter(
            ([key, v]) =>
              key !== "id" &&
              JSON.stringify(v) !== JSON.stringify((old as any)[key]),
          ),
        );
        if (Object.keys(changes).length) store.patch(value.id, changes, old);
      }
    }
  };
  return [items, save] as const;
}
export async function changeJournalSelection(
  entries: readonly { id: string }[],
  action: JournalSelectionAction,
  epoch: string,
) {
  const checkSession = () => {
    if (!status.ready || status.epoch !== epoch || repository.session().epoch !== epoch)
      throw Error("계정이 변경되었습니다. 목록을 다시 확인해 주세요.");
  };
  checkSession();
  await flushData();
  checkSession();
  const store = collectionStore("journal");
  const rows: [string, number][] = entries.map(entry => {
    const record = store.records.get(entry.id);
    if (!record || !equalSnapshotValue(record.data, entry))
      throw Error("선택한 기록이 변경되었습니다. 목록을 새로 확인해 주세요.");
    return [entry.id, record.revision];
  });
  const finish = beginExternalWrite();
  try {
    await repository.changeJournalSelection(rows, action);
    if (repository.session().epoch === epoch && status.epoch === epoch) await store.load();
  } finally {
    finish();
  }
}
export async function retryPending() {
  for (const store of stores.values()) if (store.error) await store.retry();
}
export async function flushData():Promise<void> {
  do {
    while (status.pending > 0) {
      if (status.error) throw new Error(status.error);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    // Wait for the draft cleanup after the last committed record.
    await Promise.all([...stores.values()].map(store => store.waitIdle()));
    if (status.error) throw new Error(status.error);
  } while (status.pending);
}
async function loadCollections() {
  if (isDesktop) {
    const session=repository.session().epoch;
    changedWhileLoading.clear();
    const snapshot=await invoke<Workspace>("core_read_workspace",{session});
    if(session!==repository.session().epoch) throw new Error("계정이 변경되었습니다.");
    for(const kind of kinds){
      const entry=snapshot[kind];
      if(!Array.isArray(entry?.records))throw new Error(kind+" · 기록 형식 오류");
      checkDraft(entry.draft);
    }
    for(const kind of kinds) {
      const entry=snapshot[kind];
      collectionStore(kind).install(entry.records,entry.draft);
    }
    return;
  }
  // Never start a second session while a failed sibling is still reading drafts.
  const results = await Promise.allSettled(kinds.map(async kind => {
    const store = collectionStore(kind);
    await store.load();
    await store.recoverDraft();
  }));
  const failures = results.flatMap((r,i) =>
    r.status === "rejected" ? [kinds[i]+" · "+String(r.reason)] : []);
  if (failures.length) throw new Error(failures.join("\n"));
}
function reloadKind(kind:RecordKind) {
  const epoch=repository.session().epoch;
  void collectionStore(kind).load().catch(error=>{
    if(status.ready && epoch===repository.session().epoch){
      collectionStore(kind).error=String(error);
      report();
    }
  });
}
function publishWorkspace(){
  status={...status,ready:true,epoch:repository.session().epoch};
  report();
  for(const kind of changedWhileLoading)reloadKind(kind);
  changedWhileLoading.clear();
}
let initialized: Promise<void> | undefined;
export function initializeData() {
  if (initialized) return initialized;
  initialized = (async () => {
    if (isDesktop) {
      const { listen } = await import("@tauri-apps/api/event");
      await listen<string>("core:changed", (event) => {
        const kind=event.payload as WorkspaceKind;
        if(!kinds.includes(kind))return;
        if(!status.ready)changedWhileLoading.add(kind);
        else reloadKind(kind);
      });
      await listen<{epoch:string}>("core:session", event => {
        if (!refreshing && status.ready && status.epoch === event.payload.epoch) return;
        void refreshSession().catch(() => { /* displayed by the session gate */ });
      });
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().onCloseRequested((event) => {
        if (status.pending || suspended.size || refreshing) {
          event.preventDefault();
          status = {
            ...status,
            error:
              status.error ||
              "미저장 내용이 있습니다. 저장 상태를 확인하세요. 다른 계정에서 작업했다면 원래 계정으로 돌아가 저장해 주세요.",
          };
          notifyStatus();
        }
      });
      // Subscribe first, so a transition during startup queues another read.
      await refreshSession();
      return;
    } else {
      await repository.initialize();
      await loadCollections();
      window.addEventListener("storage", (event) => {
        if (event.key && !event.key.startsWith("archive.preview.v2.")) return;
        for (const kind of kinds) void collectionStore(kind).load().catch(error=>{
          collectionStore(kind).error=String(error);
          report();
        });
      });
    }
    publishWorkspace();
  })();
  return initialized;
}
const suspended = new Map<string, Map<RecordKind, Operation[]>>();
function draftOwner() {
  const {uid}=repository.session();
  return uid === null ? "guest" : "account:"+uid;
}
let refreshing: Promise<void> | undefined;
let requested = 0;
export function awaitSessionRefresh(epoch: string) {
  if (refreshing) return refreshing;
  if (!status.ready || repository.session().epoch !== epoch || status.epoch !== epoch)
    return refreshSession();
  return Promise.resolve();
}
export function refreshSession() {
  requested++;
  if (!refreshing) refreshing = Promise.resolve().then(drainSessionChanges);
  return refreshing;
}
async function drainSessionChanges() {
  try {
    for (;;) {
      const revision = requested;
      try {
        await performRefresh(revision);
      } catch (error) {
        if (revision !== requested) continue;
        sessionError = String(error);
        status = { ...status, ready:false };
        report();
        throw error;
      }
      if (revision === requested) return;
    }
  } finally {
    refreshing = undefined;
  }
}
async function performRefresh(revision:number) {
  const owner = draftOwner();
  sessionError = "";
  status = { ...status, ready: false };
  report();
  const drafts = suspended.get(owner) ?? new Map<RecordKind, Operation[]>();
  for (const [kind, store] of stores) {
    if (store.pending.length && !drafts.has(kind)) drafts.set(kind, [...store.pending]);
    store.clear();
  }
  if (drafts.size) suspended.set(owner, drafts);
  await Promise.all([...stores.values()].map((store) => store.waitIdle()));
  await repository.initialize();
  if (revision !== requested) return;
  await loadCollections();
  if (revision !== requested) return;
  const currentOwner=draftOwner();
  const restored = suspended.get(currentOwner);
  if (restored) {
    for (const [kind, ops] of restored) collectionStore(kind).restore(ops);
    suspended.delete(currentOwner);
  }
  publishWorkspace();
}

export function exportPendingDrafts() {
  const payload = [...stores.values()]
    .filter((s) => s.pending.length)
    .map((s) => ({ kind: s.kind, operations: s.pending }));
  const url = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          { version: 1, createdAt: new Date().toISOString(), drafts: payload },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "Archive-unsaved-drafts.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
