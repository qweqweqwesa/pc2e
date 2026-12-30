import { normalizeSearchText } from "./search-normalization.ts";
import type { LockedContent } from "./note-crypto";
import { isNoteAttachment, type NoteAttachment } from "./note-attachment.ts";
import { isRichDocument, photoReferences, type RichNode } from "./rich-document.ts";
export interface Task {
  id: string;
  text: string;
  done: boolean;
}
export interface Note {
  id: string;
  title: string;
  body: string;
  bodyDocument?: RichNode | null;
  locked?: LockedContent | null;
  extra: string;
  tasks: Task[];
  createdAt: string;
  updatedAt: string;
  favorite: boolean;
  pinned?: boolean;
  tags?: string[];
  folderId?: string;
  attachments?: NoteAttachment[];
  deleted: boolean;
  folder: string;
  cover?: string;
  fontSize: number;
}
export const NOTE_PREFIX = "archive.v1.note.";
export function createNote(title = ""): Note {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title,
    body: "",
    extra: "",
    tasks: [],
    createdAt: now,
    updatedAt: now,
    favorite: false,
    deleted: false,
    folder: "",
    folderId: "",
    fontSize: 13,
  };
}
export function isNote(value: unknown): value is Note {
  if (!value || typeof value !== "object") return false;
  const n = value as Partial<Note>;
  return (
    typeof n.id === "string" &&
    n.id.length > 0 &&
    typeof n.title === "string" &&
    typeof n.body === "string" &&
    (n.bodyDocument == null || isRichDocument(n.bodyDocument)) &&
    (n.locked == null ||
      (n.locked.version === 1 &&
        typeof n.locked.salt === "string" &&
        /^[A-Za-z0-9+/]{22}==$/.test(n.locked.salt) &&
        typeof n.locked.iv === "string" &&
        /^[A-Za-z0-9+/]{16}$/.test(n.locked.iv) &&
        typeof n.locked.ciphertext === "string" &&
        n.locked.ciphertext.length < 5000000 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(n.locked.ciphertext))) &&
    typeof n.extra === "string" &&
    (!n.locked ||
      (n.body === "" &&
        n.bodyDocument == null &&
        n.extra === "" &&
        !n.cover &&
        !n.tasks?.length &&
        !n.attachments?.length &&
        !n.tags?.length)) &&
    typeof n.createdAt === "string" &&
    Number.isFinite(Date.parse(n.createdAt)) &&
    typeof n.updatedAt === "string" &&
    Number.isFinite(Date.parse(n.updatedAt)) &&
    (n.attachments === undefined ||
      (Array.isArray(n.attachments) &&
        n.attachments.length <= 100 &&
        n.attachments.every(isNoteAttachment))) &&
    typeof n.favorite === "boolean" &&
    (n.pinned === undefined || typeof n.pinned === "boolean") &&
    (n.tags === undefined ||
      (Array.isArray(n.tags) &&
        n.tags.every(
          (t) => typeof t === "string" && t.length > 0 && t.length <= 64,
        ) &&
        n.tags.length <= 64)) &&
    (n.folderId === undefined || typeof n.folderId === "string") &&
    typeof n.deleted === "boolean" &&
    typeof n.folder === "string" &&
    (n.cover === undefined || typeof n.cover === "string") &&
    typeof n.fontSize === "number" &&
    n.fontSize >= 10 &&
    n.fontSize <= 36 &&
    Array.isArray(n.tasks) &&
    n.tasks.every(
      (t) =>
        t &&
        typeof t.id === "string" &&
        typeof t.text === "string" &&
        typeof t.done === "boolean",
    )
  );
}
export function parseBackup(text: string): Note[] {
  const data: unknown = JSON.parse(text);
  if (
    !data ||
    typeof data !== "object" ||
    !("version" in data) ||
    data.version !== 1 ||
    !("notes" in data) ||
    !Array.isArray(data.notes) ||
    !data.notes.every(isNote)
  ) {
    throw new Error("지원하는 아카이브 백업 파일이 아닙니다.");
  }
  const ids = new Set<string>();
  for (const note of data.notes) {
    if (ids.has(note.id)) throw new Error("중복된 메모가 있는 백업입니다.");
    ids.add(note.id);
  }
  return data.notes;
}

export function noteHasChecklist(note: Note) {
  const containsTask = (node: RichNode): boolean =>
    node.type === "taskList" || (node.content?.some(containsTask) ?? false);
  return !note.locked && (note.tasks.length > 0 || /[☐☑]/.test(note.body) ||
    (!!note.bodyDocument && containsTask(note.bodyDocument)));
}

export function noteSearchText(note: Note) {
  const fields = note.locked ? [note.title] : [
    note.title, note.body, note.extra,
    ...note.tasks.map((task) => task.text), ...(note.tags ?? []),
  ];
  return normalizeSearchText(fields.join(" "));
}

export function filterNotes(
  notes: Note[],
  filter: string,
  query: string,
  preferences: { sort: "updatedAt" | "createdAt" | "title"; descending: boolean } =
    { sort: "updatedAt", descending: true },
  searchMatches?: ReadonlySet<string>,
): Note[] {
  const words = normalizeSearchText(query).split(" ").filter(Boolean);
  const titleKeys = new Map<string, string>();
  function titleKey(note: Note) {
    const cached = titleKeys.get(note.id);
    if (cached !== undefined) return cached;
    const key = normalizeSearchText(noteSummary(note).title);
    titleKeys.set(note.id, key);
    return key;
  }
  return notes
    .filter((n) => (filter === "trash" ? n.deleted : !n.deleted))
    .filter((n) => filter !== "favorites" || n.favorite)
    .filter((n) => filter !== "pinned" || n.pinned)
    .filter((n) => filter !== "tasks" || noteHasChecklist(n))
    .filter((n) => filter !== "photos" ||
      n.attachments?.some((file) => file.mime.startsWith("image/")) ||
      photoReferences(n.bodyDocument).size > 0)
    .filter((n) => filter !== "unfiled" || (!n.folderId && !n.folder))
    .filter(
      (n) =>
        !filter.startsWith("tag:") || (n.tags ?? []).includes(filter.slice(4)),
    )
    .filter(
      (n) =>
        !filter.startsWith("folder-id:") || n.folderId === filter.slice(10),
    )
    .filter(
      (n) => !filter.startsWith("folder:") || (!n.folderId && n.folder === filter.slice(7)),
    )
    .filter((note) => {
      if (searchMatches) return searchMatches.has(note.id);
      if (!words.length) return true;
      const text = noteSearchText(note);
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => {
      const pinned = Number(!!b.pinned) - Number(!!a.pinned);
      if (pinned) return pinned;
      const { sort, descending } = preferences;
      const left = sort === "title" ? titleKey(a) : Date.parse(a[sort]) || 0;
      const right = sort === "title" ? titleKey(b) : Date.parse(b[sort]) || 0;
      const order = left < right ? -1 : left > right ? 1 : 0;
      if (order) return descending ? -order : order;
      if (a.id === b.id) return 0;
      return a.id < b.id ? -1 : 1;
    });
}

export function noteSummary(note: Note) {
  const title = note.title.trim();
  if (note.locked) return {title: title || "잠긴 메모", preview:""};
  const lines = note.body.slice(0,480).replace(/\uFFFC/g,"사진").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  return {title: title || lines.shift() || "제목 없음", preview: lines.join(" ")};
}
