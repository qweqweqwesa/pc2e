import { utcCalendarDay } from "./calendar.ts";
import { useSyncExternalStore } from "react";
import { collectionStore } from "../core/data-store";
import { noteHasChecklist, type Note } from "./model";
export interface NoteFolder {
  id: string;
  title: string;
  type: "folder" | "smart";
  parentId?: string;
  tags: string[];
  match: "all" | "any";
  favorites?: boolean;
  checklist?: boolean;
  updatedAfter?: string;
}
export interface NotePreferences {
  id: string;
  sort: "updatedAt" | "createdAt" | "title";
  layout: "list" | "gallery";
  descending: boolean;
}
const folders = collectionStore("note_folder"),
  preferences = collectionStore("note_settings");
export function useNoteFolders() {
  return useSyncExternalStore(
    folders.subscribe,
    folders.getSnapshot,
  ) as unknown as NoteFolder[];
}
export function useNotePreferences(): NotePreferences {
  const values = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
  );
  return (
    (values.find(
      (v) => v.id === "notes-preferences",
    ) as unknown as NotePreferences) ?? {
      id: "notes-preferences",
      sort: "updatedAt",
      layout: "list",
      descending: true,
    }
  );
}
export function setNotePreferences(patch: Partial<NotePreferences>) {
  const current = preferences.items.find((v) => v.id === "notes-preferences");
  if (current) preferences.patch(current.id, patch);
  else
    preferences.create({
      id: "notes-preferences",
      sort: "updatedAt",
      layout: "list",
      descending: true,
      ...patch,
    });
}
export function saveNoteFolder(
  value: Omit<NoteFolder, "id">,
  id: string = crypto.randomUUID(),
) {
  if (!value.title.trim()) throw Error("폴더 이름을 입력하세요.");
  if (
    value.title.length > 200 ||
    value.tags.length > 64 ||
    value.tags.some((t) => t.length > 64)
  )
    throw Error("폴더 이름은 200자, 태그는 각각 64자·64개 이하여야 합니다.");
  if (value.parentId === id) throw Error("폴더를 자기 안에 넣을 수 없습니다.");
  let parent = value.parentId;
  const seen = new Set<string>([id]);
  while (parent) {
    if (seen.has(parent)) throw Error("폴더 순환 구조를 만들 수 없습니다.");
    seen.add(parent);
    parent = String(folders.items.find((f) => f.id === parent)?.parentId ?? "");
  }
  const existing = folders.items.find((v) => v.id === id);
  if (existing) folders.patch(id, value);
  else folders.create({ id, ...value });
  return id;
}
export function removeNoteFolder(id: string) {
  folders.remove(id);
}
export function noteTags(note: Note) {
  return [
    ...new Set([
      ...(note.tags ?? []),
      ...[
        ...`${note.body}\n${note.extra}`.matchAll(
          /(?:^|\s)#([\p{L}\p{N}_-]+)/gu,
        ),
      ].map((m) => m[1]),
    ]),
  ];
}
export function matchesSmartFolder(note: Note, folder: NoteFolder) {
  const tags = noteTags(note),
    rules: boolean[] = [];
  if (folder.tags.length)
    rules.push(
      folder.match === "all"
        ? folder.tags.every((t) => tags.includes(t))
        : folder.tags.some((t) => tags.includes(t)),
    );
  if (folder.favorites) rules.push(note.favorite);
  if (folder.checklist) rules.push(noteHasChecklist(note));
  if (folder.updatedAfter) {
    const day = utcCalendarDay(note.updatedAt);
    rules.push(day !== undefined && day >= folder.updatedAfter);
  }
  return rules.length === 0 || rules.every(Boolean);
}
