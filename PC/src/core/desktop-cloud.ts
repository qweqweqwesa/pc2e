import { matchesSyncPattern, syncContract, validNoteFolder, validNoteSettings } from "../lib/sync-contract.generated.ts";
import { validBrowserRecord } from "../lib/browser.ts";
import { validateCalendarRecord, type CalendarEvent } from "../lib/calendar.ts";
import { isJournalEntry } from "../lib/journal.ts";
import { isNote } from "../lib/model.ts";
import type { SyncRecord, PersonalKind } from "./repository";
export const desktopKinds: PersonalKind[] = [
  "note",
  "event",
  "journal",
  "bookmark",
  "note_folder",
  "note_settings",
];
// Legacy records stay valid for local backups without joining live sync.
export function localOnlyDesktopDocument(key: string) {
  return key.startsWith("bookmark_") ||
    (key.startsWith("note_settings_") && key !== "note_settings_notes-preferences");
}
export function desktopCloudPath(uid: string) {
  if (!uid || uid.length > 128 || /[/.\u0000-\u001f]/.test(uid))
    throw new Error("계정 식별자 오류");
  return `users/${uid}/desktopV2`;
}
function validCalendarDay(value: string) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validNoteTimestamp(value: string) {
  const day = value.slice(0, 10);
  if (!validCalendarDay(day)) return false;
  if (value === day) return true;
  const time = value.slice(10);
  return matchesSyncPattern(time, syncContract.noteTimePattern);
}

function validLockedCiphertext(value: string) {
  if (value.length % 4 !== 0) return false;
  try { return atob(value).length >= 16; }
  catch { return false; }
}

export function validPersonal(kind: string, data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  if (kind === "note_settings") {
    return d.id === "notes-preferences" && validNoteSettings(d);
  }
  if (kind === "note_folder")
    return typeof d.id === "string" && validNoteFolder(d, validCalendarDay);
  if (typeof d.id !== "string" || !d.id || typeof d.title !== "string")
    return false;
  if (kind === "note") return isNote(data) && data.body.length <= syncContract.noteBodyLength &&
    validNoteTimestamp(data.createdAt) && validNoteTimestamp(data.updatedAt) &&
    (!data.locked || validLockedCiphertext(data.locked.ciphertext)) &&
    (data.attachments ?? []).every((file) => validNoteTimestamp(file.createdAt)) &&
    new Set((data.attachments ?? []).map(file=>file.id)).size === (data.attachments ?? []).length;
  if (kind === "event") {
    try { validateCalendarRecord(d as unknown as CalendarEvent); return true; }
    catch { return false; }
  }
  if (kind === "journal") return isJournalEntry(data);
  if (kind === "bookmark") return validBrowserRecord(data);
  return false;
}
export interface CloudEnvelope {
  schemaVersion: 2;
  kind: PersonalKind;
  id: string;
  version: string;
  deleted: boolean;
  payload: string;
}
export function encodeCloudPayload(data: SyncRecord["data"]) {
  const payload = JSON.stringify(data);
  if (new TextEncoder().encode(payload).length > syncContract.payloadBytes)
    throw new Error(
      "동기화 항목이 700KB를 넘습니다. 표지 이미지 크기를 줄여 주세요.",
    );
  return payload;
}
export function encodeCloud(item: SyncRecord): CloudEnvelope {
  if (item.kind === "note_settings" && item.id !== "notes-preferences")
    throw new Error("지원하지 않는 메모 보기 설정입니다.");
  if (
    !desktopKinds.includes(item.kind) ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(item.id) ||
    (!item.deleted && !validPersonal(item.kind, item.data)) ||
    item.data.id !== item.id ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(item.version)
  )
    throw new Error("동기화 데이터 형식이 올바르지 않습니다.");
  return {
    schemaVersion: 2,
    kind: item.kind,
    id: item.id,
    version: item.version,
    deleted: item.deleted,
    payload: encodeCloudPayload(item.deleted ? { id: item.id } : item.data),
  };
}
export function decodeCloud(documentId: string, value: unknown): SyncRecord {
  const v = value as CloudEnvelope;
  if (
    !v ||
    v.schemaVersion !== 2 ||
    !desktopKinds.includes(v.kind) ||
    documentId !== `${v.kind}_${v.id}` ||
    typeof v.payload !== "string" ||
    new TextEncoder().encode(v.payload).length > syncContract.payloadBytes ||
    typeof v.deleted !== "boolean"
  )
    throw new Error("서버 동기화 데이터 형식 오류");
  const item: SyncRecord = {
    kind: v.kind,
    id: v.id,
    data: JSON.parse(v.payload),
    version: v.version,
    deleted: v.deleted,
    revision: 0,
    baseVersion: "",
  };
  encodeCloud(item);
  return item;
}

export function decodeCloudChanges(changes: {id:string; value:unknown; removed?:boolean}[], rejected: Map<string,unknown>) {
  const records: SyncRecord[] = [];
  for (const change of changes) {
    if (localOnlyDesktopDocument(change.id)) { rejected.delete(change.id); continue; }
    if (change.removed) { rejected.delete(change.id); continue; }
    try { const record=decodeCloud(change.id,change.value); rejected.delete(change.id); records.push(record); }
    catch { rejected.set(change.id,change.value); }
  }
  return records;
}
