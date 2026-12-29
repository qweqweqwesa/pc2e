import { isJournalEntry, journalStamp, nextJournalTime } from "../lib/journal";
import { equalSnapshotValue } from "../lib/snapshot-equality";
import { cloudMaintenanceActive } from "./cloud-maintenance";
import { createAttachmentSync } from "./attachment-sync";
import { flushData } from "./data-store";
import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { createFirebaseAuth } from "./firebase";
import {
  repository,
  type SyncRecord,
  type SyncConflictBaseline,
  type PersonalKind,
  type Session,
} from "./repository";
import { desktopCloudPath, encodeCloud, encodeCloudPayload, decodeCloud, decodeCloudChanges, localOnlyDesktopDocument } from "./desktop-cloud";
import { SyncEngine, type SyncState } from "./sync-engine";
import { SyncRun } from "./sync-run";
const cloudSends = new Map<Promise<void | false>, string>();
export async function awaitCloudSends(uid?: string) {
  const active = [...cloudSends].filter(([, account]) => uid === undefined || uid === account);
  await Promise.allSettled(active.map(([job]) => job));
}
let engine: SyncEngine | undefined;
let run: SyncRun | undefined;
let state: SyncState = {
  running: false,
  ready: false,
  pending: 0,
  conflicts: 0,
  error: "",
  retryAt: 0,
};
type Activity={received:number;written:number;last:number;mode:string;log:string[]};
const emptyActivity=():Activity=>({received:0,written:0,last:0,mode:"연결 대기",log:[]});
let activity=emptyActivity();
export function useActivity(){
  return useSyncExternalStore(fn=>{listeners.add(fn);return ()=>{listeners.delete(fn)}},()=>activity);
}
function report(message:string,patch:Partial<Activity>={}){
  activity={...activity,...patch,log:[new Date().toLocaleTimeString()+"  "+message,...activity.log].slice(0,24)};
  listeners.forEach(fn=>fn());
}
const listeners = new Set<() => void>();
const publish = (next: SyncState) => {
  if (Object.keys(next).every(key => next[key as keyof SyncState] === state[key as keyof SyncState])) return;
  if(next.error && next.error!==state.error) report("동기화 오류 발생 · 계정 설정에서 확인");
  state = next;
  listeners.forEach((fn) => fn());
};
export function useSyncState() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => state,
  );
}
const syncsRecord = (item: Pick<SyncRecord, "kind" | "id">) =>
  !localOnlyDesktopDocument(`${item.kind}_${item.id}`);

export async function startSync() {
  if (cloudMaintenanceActive()) throw Error("클라우드 데이터 정리가 끝난 뒤 동기화를 시작하세요.");
  stopSync();
  const owner = new SyncRun();
  run = owner;
  const session = repository.session();
  let firebaseAccountMatches = () => true;
  const valid = () => {
    if (!owner.active) return false;
    if (repository.session().epoch === session.epoch && firebaseAccountMatches()) return true;
    if (run === owner) stopSync();
    else owner.stop();
    return false;
  };
  publish({ ...state, running: true, ready: false, error: "", retryAt: 0 });
  try {
    const auth = await createFirebaseAuth();
    if (!valid()) return;
    const uid = auth.currentUser?.uid;
    if (!uid || uid !== session.uid)
      throw new Error("검증된 Google 계정으로 먼저 연결하세요.");
    firebaseAccountMatches = () => auth.currentUser?.uid === uid;
    // A stopped Firestore transaction can still commit. Read the new baseline after it settles.
    await awaitCloudSends(uid);
    if (!valid()) return;
    const backupState = await invoke<{ paused: boolean }>("core_backups", {
      session: session.epoch,
    });
    if (backupState.paused)
      throw new Error(
        "복원 후 동기화가 보류되어 있습니다. 데이터 저장소에서 확인하세요.",
      );
    if (!valid()) return;
    const {
      getFirestore,
      collection,
      doc,
      onSnapshot, query, where, Timestamp,
      runTransaction,
      serverTimestamp,
    } = await import("firebase/firestore");
    if (!valid()) return;
    const { listen } = await import("@tauri-apps/api/event");
    if (!valid()) return;
    owner.own(
      await listen<Session>("core:session", (event) => {
        if (event.payload.epoch !== session.epoch && owner.active) stopSync();
      }),
    );
    if (!valid()) return;
    const db = getFirestore(auth.app);
    const path = desktopCloudPath(uid);
    const call = <T>(command: string, args: object = {}) => {
      if (!valid())
        return Promise.reject(new Error("계정 연결이 변경되었습니다."));
      return invoke<T>(command, { ...args, session: session.epoch });
    };
    // Only reuse a checkpoint with the exact durable local revision and account.
    const projectId = auth.app.options?.projectId;
    const checkpointKey = projectId ? "archive.cursor.2."+projectId+"."+uid : undefined;
    let baselineAt=Date.now();
    let since: InstanceType<typeof Timestamp> | undefined;
    try {
      const c=checkpointKey && JSON.parse(localStorage.getItem(checkpointKey) || "null");
      if(c && Number.isSafeInteger(c.revision) && c.revision>0 &&
         Number.isSafeInteger(c.seconds) && c.seconds>0 && c.seconds<=Math.floor(Date.now()/1000) &&
         Number.isInteger(c.nanoseconds) && c.nanoseconds>=0 && c.nanoseconds<1_000_000_000 &&
         Number.isSafeInteger(c.at) && Date.now()>=c.at && Date.now()-c.at<86400000 &&
         c.revision===(await call<{revision:number}>("core_status")).revision)
        { since=new Timestamp(c.seconds,c.nanoseconds); baselineAt=c.at; }
    } catch { /* Missing cache always falls back to a full snapshot. */ }
    if (!valid()) return;
    const attachments = await createAttachmentSync(auth, session, valid);
    owner.own(() => attachments.stop());
    if (!valid()) return;
    const saved = await call<Record<string,unknown>>("core_sync_quarantine");
    if (!valid()) return;
    const rejected = new Map<string,unknown>(Object.entries(saved).filter(([key]) =>
      !localOnlyDesktopDocument(key)));
    if (rejected.size) { since=undefined; baselineAt=Date.now(); }

    const mode=since?"변경분 조회":"전체 조회";
    report(mode,{mode});
    let newest=since;
    let checkpointTimer:ReturnType<typeof setTimeout>|undefined;
    owner.own(()=>clearTimeout(checkpointTimer));
    let savedEntries:Record<string,unknown> = saved;
    let receiving = Promise.resolve();
    let transactionRead: { key: string; superseded: boolean } | undefined;
    const publishSyncState = (next: SyncState) => {
      if (!valid()) return;
      const quarantine = rejected.size ? `수신 보류 ${rejected.size}개 · 다른 항목은 계속 동기화합니다.` : "";
      publish({ ...next, error: [next.error, quarantine].filter(Boolean).join(" · ") });
      if (!next.running) owner.stop();
    };
    const current = new SyncEngine(
      {
        pending: async () => (await call<SyncRecord[]>("core_sync_pending")).filter(syncsRecord),
        receive: (item) => call("core_sync_receive", { item }),
        acknowledge: (item) => call("core_sync_ack", { item }),
        conflicts: async () => (await call<SyncRecord[]>("core_sync_conflicts")).filter(syncsRecord),
      },
      {
        watch(onRecord, onReady, onError) {
          // After any skipped cache event, the next server diff can be relative
          // to data Archive never processed. Rebuild the confirmed baseline.
          let initialized = false;
          let baselineSaved = false;
          let readinessEpoch = 0;
          let watching = true;
          const watchValid = () => watching && valid() && engine === current;
          const recordsRef=collection(db,path);
          const unsubscribe = onSnapshot(
            since ? query(recordsRef,where("updatedAt",">=",since)) : recordsRef,
            { includeMetadataChanges: true },
            (snapshot) => {
              if (!watchValid()) return;
              const snapshotEpoch = ++readinessEpoch;
              if (snapshot.metadata.fromCache) {
                if (transactionRead) transactionRead.superseded = true;
                initialized = false;
                onReady(false);
                return;
              }
              receiving = receiving.then(async () => {
                if (!watchValid()) return;
                const next = new Map(rejected);
                if (!since && next.size && !snapshot.metadata.hasPendingWrites) {
                  const present = new Set(snapshot.docs.map(doc=>doc.id));
                  for (const key of next.keys()) if (!present.has(key)) next.delete(key);
                }
                const changes = (initialized ? snapshot.docChanges({includeMetadataChanges:true}):snapshot.docs.map(doc=>({type:"added",doc})))
                  .filter(c => !c.doc.metadata.hasPendingWrites && (c.type !== "removed" || !snapshot.metadata.hasPendingWrites));
                const observation = transactionRead;
                if (observation && changes.some(change => change.doc.id === observation.key))
                  observation.superseded = true;
                const values = changes.map(c=>({id:c.doc.id,value:c.doc.data(),removed:c.type === "removed"}));
                const records = decodeCloudChanges(values,next);
                const released = [...rejected.keys()].filter(key => !next.has(key));
                for (const [key,value] of next) rejected.set(key,value);
                const entries = Object.fromEntries(next);
                if (!baselineSaved || !equalSnapshotValue(savedEntries,entries)) {
                  await call("core_sync_quarantine",{entries});
                  savedEntries = entries;
                  baselineSaved = true;
                }
                if (!watchValid()) return;
                for (const key of released) rejected.delete(key);
                publishSyncState(current.state);
                for (const record of records) onRecord(record);
                if (!snapshot.metadata.hasPendingWrites && snapshotEpoch === readinessEpoch) { initialized=true; onReady(); }
                if (released.length) void current.wake();
                if(!snapshot.metadata.hasPendingWrites && snapshotEpoch===readinessEpoch) {
                  report("서버 확인 · "+changes.length+"개 문서 처리",{received:activity.received+changes.length,last:Date.now()});
                  if (!checkpointKey) return;
                  for(const {value} of values) {
                    const t=value?.updatedAt;
                    if(t instanceof Timestamp && (!newest || t.seconds>newest.seconds ||
                      (t.seconds===newest.seconds && t.nanoseconds>newest.nanoseconds))) newest=t;
                  }
                  if (!newest) return;
                  const confirmedAt=newest;
                  clearTimeout(checkpointTimer);
                  checkpointTimer=setTimeout(()=>{
                    void (async()=>{
                      await current.idle();
                      const {revision}=await call<{revision:number}>("core_status");
                      if(!watchValid() || snapshotEpoch!==readinessEpoch || !current.state.ready ||
                        rejected.size || current.state.error || !revision) return;
                      localStorage.setItem(checkpointKey,JSON.stringify({revision,at:baselineAt,
                        seconds:confirmedAt.seconds,nanoseconds:confirmedAt.nanoseconds}));
                    })().catch(()=>{ /* A checkpoint is optional. */ });
                  },750);
                }
              }).catch(error=> { if (watchValid()) onError(error); });
            },
            onError,
          );
          return () => {
            watching = false;
            if (transactionRead) transactionRead.superseded = true;
            unsubscribe();
          };
        },
        blocked: (item) => rejected.has(`${item.kind}_${item.id}`),
        async send(item, canSend) {
          const job = (async () => {
            if (!valid() || engine !== current)
              throw new Error("계정 연결이 변경되었습니다.");
            const key = `${item.kind}_${item.id}`;
            if (!syncsRecord(item) || rejected.has(key)) return false as const;
            const value = encodeCloud(item);

            if (!canSend() || rejected.has(key)) return false as const;
            await call("core_sync_remember_write", { item });
            if (!canSend() || rejected.has(key)) return false as const;
            const deferredFiles = await attachments.prepareNote(item);
            if (!canSend() || rejected.has(key)) return false as const;
            if (!valid()) throw new Error("계정 연결이 변경되었습니다.");
            const ref = doc(db, path, key);
            const observation = { key, superseded: false };
            transactionRead = observation;
            try {
              const conflict = await runTransaction(db, async (tx) => {
                if (!canSend()) return false as const;
                if (!valid()) throw new Error("계정 연결이 변경되었습니다.");
                const remote = await tx.get(ref);
                if (!canSend()) return false as const;
                if (!valid()) throw new Error("계정 연결이 변경되었습니다.");
                if (rejected.has(key)) return false as const;
                const confirmed = remote.exists() ? decodeCloud(key, remote.data()) : null;
                const remoteVersion = confirmed?.version ?? "";
                if (confirmed && remoteVersion === item.version) {
                  if (confirmed.deleted !== item.deleted || !equalSnapshotValue(confirmed.data, item.deleted ? { id: item.id } : item.data))
                    return { item: confirmed, mismatch: true };
                  return;
                }
                if (remoteVersion !== item.baseVersion) {
                  if (confirmed) return { item: confirmed, mismatch: false };
                  throw new Error("서버 항목이 사라져 전송을 보류합니다. 기기 원본은 유지됩니다.");
                }
                tx.set(ref, { ...value, updatedAt: serverTimestamp() });
              });
              if (!canSend() || conflict === false) return false as const;
              if (conflict) {
                // Let any confirmed listener event for this record take precedence.
                await receiving;
                if (!canSend() || observation.superseded) return false as const;
                await call("core_sync_receive", { item: conflict.item });
                if (conflict.mismatch)
                  throw Error("서버 확인 응답의 내용이 전송 원본과 다릅니다. 원본을 보존합니다.");
                return false as const;
              }
              // Keep verified deferred files separate from the text acknowledgement.
              if (canSend()){
                attachments.queueDeferred(item,deferredFiles);
                report("서버 저장 확인 · "+item.kind,{written:activity.written+1,last:Date.now()});
              }
            } finally {
              if (transactionRead === observation) transactionRead = undefined;
            }
          })();
          cloudSends.set(job, uid);
          try { return await job; } finally { cloudSends.delete(job); }
        },
      },
      publishSyncState,
    );
    engine = current;
    owner.own(() => current.stop());
    let debounce:ReturnType<typeof setTimeout>|undefined;
    let windowStart:number|undefined;
    const drainChanges=()=>{
      clearTimeout(debounce);
      windowStart=undefined;
      if(valid())void current.wake();
    };
    owner.own(()=>clearTimeout(debounce));
    owner.own(
      await listen("core:changed", () => {
        clearTimeout(debounce);
        const now=performance.now();
        windowStart??=now;
        const remaining=15000-(now-windowStart);
        if(remaining<=0)drainChanges();
        else debounce=setTimeout(drainChanges,Math.min(3000,remaining));
      }),
    );
    if (!valid()) return;
    current.start();
    const resume = () => {
      drainChanges();
    };
    const background=()=>{if(document.visibilityState==="hidden" && windowStart!==undefined) drainChanges()};
    if(typeof document!=="undefined")document.addEventListener?.("visibilitychange",background);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    owner.own(() => {
      if(typeof document!=="undefined")document.removeEventListener?.("visibilitychange",background);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
    });
  } catch (error) {
    if (!owner.active) return;
    if (run === owner) stopSync();
    publish({ ...state, error: String(error) });
    throw error;
  }
}
export function syncNeedsLoginRefresh() {
  return state.error.includes("클라우드 로그인을 갱신해야 합니다.");
}
export function retrySync() {
  window.dispatchEvent(new Event("archive:retry-files"));
  return engine && state.running ? engine.retry() : startSync();
}
export function stopSync() {
  activity=emptyActivity();
  listeners.forEach(fn=>fn());
  const old = run;
  run = undefined;
  engine = undefined;
  old?.stop();
  publish({ ...state, running: false, ready: false, retryAt: 0 });
}
export async function syncConflicts() {
  const session=repository.session().epoch;
  await flushData();
  if(repository.session().epoch!==session)throw Error("계정이 바뀌었습니다. 충돌 확인을 다시 여세요.");
  const conflicts=await repository.conflicts();
  if(repository.session().epoch!==session)throw Error("계정이 바뀌었습니다. 충돌 확인을 다시 여세요.");
  return conflicts.filter(syncsRecord).map(item=>({...item,reviewSession:session}));
}
export function canCopyJournalConflict(item: SyncRecord) {
  return item.kind === "journal" && !!item.local && !item.local.deleted &&
    item.local.data.deleted !== true;
}

export async function copyJournalConflict(item: SyncRecord) {
  const session = repository.session();
  if (!session.uid || item.reviewSession !== session.epoch)
    throw Error("계정이 바뀌었습니다. 충돌 확인을 다시 여세요.");
  const local = item.local?.data;
  const version = item.local?.version;
  if (!version || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(version))
    throw Error("기기 버전을 확인하지 못했습니다. 충돌 확인을 다시 여세요.");
  if (!canCopyJournalConflict(item) || !isJournalEntry(local) || local.id !== item.id)
    throw Error("사본으로 저장할 감상기록을 찾지 못했습니다.");
  await flushData();
  if (repository.session().epoch !== session.epoch)
    throw Error("계정이 바뀌었습니다. 충돌 확인을 다시 여세요.");
  const records = await repository.list<{ id: string; orderKey?: string }>("journal");
  if (repository.session().epoch !== session.epoch)
    throw Error("계정이 바뀌었습니다. 충돌 확인을 다시 여세요.");
  const copy = journalStamp(
    { ...local, id: "journal-copy-" + version.toLowerCase() },
    undefined,
    nextJournalTime(records.map(({ data }) => data)),
  );
  if (!isJournalEntry(copy)) throw Error("사본의 감상기록 형식이 올바르지 않습니다.");
  encodeCloudPayload(copy);
  const inserted = await repository.putJournalConflictCopy(copy);
  if (repository.session().epoch === session.epoch) void engine?.wake();
  return inserted;
}
export async function resolveSync(
  kind: PersonalKind,
  id: string,
  useRemote: boolean,
  expectedRemote: SyncConflictBaseline,
  expectedLocal: SyncRecord["local"],
  expectedSession: string | undefined,
) {
  if (!syncsRecord({ kind, id })) throw Error("이 항목은 기기에서만 관리합니다.");
  if(expectedLocal===undefined)throw Error("충돌 확인을 다시 열어 양쪽 내용을 비교하세요.");
  if(expectedSession!==repository.session().epoch)throw Error("계정이 바뀌었습니다. 충돌 확인을 다시 여세요.");
  await flushData();
  if(expectedSession!==repository.session().epoch)throw Error("계정이 바뀌었습니다. 충돌 확인을 다시 여세요.");
  await repository.resolve(kind, id, useRemote, expectedRemote, expectedLocal);
  if (repository.session().epoch === expectedSession) void engine?.wake();
}
