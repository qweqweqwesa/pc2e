import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../lib/desktop";
export type PersonalKind =
  "note" | "event" | "journal" | "bookmark" | "note_folder" | "note_settings";
export type MusicKind =
  "track" | "playlist" | "music_favorite" | "play_history";
export type RecordKind = PersonalKind | MusicKind;
export interface StoredRecord<T> {
  id: string;
  data: T;
  revision: number;
}
export type JournalSelectionAction = "trash" | "restore" | "purge";
export interface Session {
  syncPaused?: boolean;
  epoch: string;
  uid: string | null;
}
export interface CoreStatus {
  schemaVersion: number;
  revision: number;
  privateRecords: number;
  musicRecords: number;
}
export interface SyncRecord {
  reviewSession?: string;
  local?: {data:{id:string;[key:string]:unknown};revision:number;deleted:boolean;version:string}|null;
  kind: PersonalKind;
  id: string;
  data: { id: string; [key: string]: unknown };
  revision: number;
  baseVersion: string;
  version: string;
  deleted: boolean;
}
export type SyncConflictBaseline = Pick<SyncRecord, "version" | "deleted" | "data">;
let session: Session = { epoch: "preview", uid: null };
const prefix = (kind: RecordKind) => `archive.preview.v2.${kind}.`;
const key = (kind: RecordKind, id: string) => prefix(kind) + id;
const send = <T>(command: string, args: object = {}) =>
  invoke<T>(command, { ...args, session: session.epoch });
function read<T>(kind: RecordKind, id: string): StoredRecord<T> | undefined {
  const text = localStorage.getItem(key(kind, id));
  return text ? JSON.parse(text) : undefined;
}
function browserPut<T extends { id: string }>(
  kind: RecordKind,
  data: T,
  expected: number,
): StoredRecord<T> {
  const existing = read<T>(kind, data.id);
  if ((existing?.revision ?? 0) !== expected)
    throw new Error("다른 창에서 수정되었습니다. 다시 확인하세요.");
  const record = {
    id: data.id,
    data,
    revision: Math.max(Date.now(), (existing?.revision ?? 0) + 1),
  };
  localStorage.setItem(key(kind, data.id), JSON.stringify(record));
  return record;
}
export const repository = {
  session: () => session,
  async initialize() {
    if (isDesktop) session = await invoke<Session>("core_session");
  },
  async status(): Promise<CoreStatus> {
    if (!isDesktop) throw new Error("SQLite는 설치형 PC 앱에서 사용합니다.");
    return send("core_status");
  },
  async list<T extends { id: string }>(
    kind: RecordKind,
  ): Promise<StoredRecord<T>[]> {
    if (isDesktop) return send("core_list", { kind });
    const result: StoredRecord<T>[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix(kind)))
        result.push(JSON.parse(localStorage.getItem(k)!));
    }
    return result;
  },
  async put<T extends { id: string }>(
    kind: RecordKind,
    data: T,
    expectedRevision: number,
  ): Promise<StoredRecord<T>> {
    return isDesktop
      ? send("core_put", { kind, id: data.id, data, expectedRevision })
      : browserPut(kind, data, expectedRevision);
  },
  async patch<T extends { id: string }>(
    kind: RecordKind,
    id: string,
    patch: object,
    expected: object,
  ): Promise<StoredRecord<T>> {
    const changes = Object.fromEntries(
      Object.entries(patch).map(([k, v]) => [k, v === undefined ? null : v]),
    );
    if (isDesktop) return send("core_patch", { kind, id, changes, expected });
    const current = read<any>(kind, id);
    if (!current) throw new Error("기록이 삭제되었습니다.");
    const data = { ...current.data };
    for (const [field, value] of Object.entries(changes)) {
      if (
        field !== "updatedAt" &&
        JSON.stringify(data[field] ?? null) !==
          JSON.stringify((expected as any)[field] ?? null) &&
        JSON.stringify(data[field] ?? null) !== JSON.stringify(value)
      )
        throw new Error("다른 창에서 같은 항목을 수정했습니다.");
      if (value === null) delete data[field];
      else data[field] = value;
    }
    return browserPut(kind, data, current.revision);
  },
  async remove(
    kind: RecordKind,
    id: string,
    expectedRevision: number,
  ): Promise<void> {
    if (isDesktop) return send("core_remove", { kind, id, expectedRevision });
    if (read(kind, id)?.revision !== expectedRevision)
      throw new Error("삭제할 기록이 변경되었습니다.");
    localStorage.removeItem(key(kind, id));
  },
  async changeJournalSelection(rows: [string, number][], action: JournalSelectionAction): Promise<void> {
    const updatedAt = new Date().toISOString();
    if (isDesktop) return send("core_journal_selection", { rows, action, updatedAt });
    const records = rows.map(([id, revision]) => {
      const record = read<{ id: string; deleted?: boolean }>("journal", id);
      if (!record || record.revision !== revision || (record.data.deleted === true) === (action === "trash"))
        throw Error("선택한 기록이 변경되었습니다. 목록을 새로 확인해 주세요.");
      return record;
    });
    for (const record of records) {
      if (action === "purge") localStorage.removeItem(key("journal", record.id));
      else browserPut("journal", { ...record.data, deleted: action === "trash", updatedAt }, record.revision);
    }
  },
  async backup(): Promise<string> {
    return send("core_backup");
  },
  pending: (): Promise<SyncRecord[]> => send("core_sync_pending"),
  receive: (item: SyncRecord): Promise<void> =>
    send("core_sync_receive", { item }),
  acknowledge: (item: SyncRecord): Promise<void> =>
    send("core_sync_ack", { item }),
  putJournalConflictCopy: (data: SyncRecord["data"]): Promise<boolean> =>
    send("core_journal_conflict_copy", { id: data.id, data }),
  conflicts: (): Promise<SyncRecord[]> => send("core_sync_conflicts"),
  resolve: (
    kind: PersonalKind,
    id: string,
    useRemote: boolean,
    expectedRemote: SyncConflictBaseline,
    expectedLocal: SyncRecord["local"],
  ): Promise<void> =>
    send("core_sync_resolve", { kind, id, useRemote, expectedRemote, expectedLocal }),
};
