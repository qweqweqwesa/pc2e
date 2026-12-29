import { useSyncExternalStore } from "react";
import { type Note, createNote } from "./model";
import { isDesktop } from "./desktop";
import { repository } from "../core/repository";
import { notePinTarget } from "./native-features";
import { collectionStore, useDataStatus } from "../core/data-store";
const store = collectionStore("note");
export function getNotes() {
  return store.items as unknown as Note[];
}
export function updateNote(
  id: string,
  patch: Partial<Note>,
  base?: Partial<Note>,
) {
  store.patch(id, { ...patch, updatedAt: new Date().toISOString() }, base);
}
export function updateNotes(notes: Note[], patch: Partial<Note>) {
  const updatedAt = new Date().toISOString();
  store.patchMany(notes.map((base) => ({ id: base.id, patch: { ...patch, updatedAt }, base })));
}
export async function toggleNotePins(notes: Note[]) {
  if (!notes.length) return;
  const { epoch } = repository.session();
  const pinned = await notePinTarget(notes.length, notes.filter((note) => note.pinned).length);
  if (repository.session().epoch !== epoch) throw Error("계정이 변경되었습니다.");
  const current = new Map(getNotes().map((note) => [note.id, note]));
  const targets = notes.map((note) => {
    const latest = current.get(note.id);
    if (!latest || latest.deleted !== note.deleted || !!latest.pinned !== !!note.pinned)
      throw Error("메모가 변경되었습니다. 목록에서 다시 선택하세요.");
    return latest;
  });
  updateNotes(targets.filter((note) => !!note.pinned !== pinned), { pinned });
}
export function addNote(note = createNote()) {
  store.create(note);
  return note.id;
}
export function deletePermanently(notes: Note[]) {
  if (notes.some((note) => !note.deleted)) throw Error("휴지통에 있는 메모만 영구 삭제할 수 있습니다.");
  store.removeMany(notes);
}
export function importNotes(incoming: Note[]) {
  for (const note of incoming) {
    const current = getNotes().find((n) => n.id === note.id);
    if (!current) store.create(note);
    else if (note.updatedAt >= current.updatedAt) {
      const { id, ...patch } = note;
      store.patch(id, patch);
    }
  }
}
export function seedNotes() {
  if (
    isDesktop ||
    localStorage.getItem("archive.preview.v2.initialized") ||
    getNotes().length
  )
    return;
  const now = Date.now();
  const seed = [
    {
      title: "도쿄 여행 계획",
      body: "11월 말 도쿄 여행을 위한 계획을 정리합니다.\n항공권, 숙소, 가볼 곳, 맛집 리스트와 예산을 미리 체크해요.",
      extra:
        "지하철 3일권 구매하기\n도쿄 스카이트리, 아사쿠사, 시부야, 하라주쿠\n맛집: 이치란 라멘, 스시 다이, 긴자 카페",
      tasks: [
        "항공권 예매하기",
        "숙소 예약하기",
        "가볼 곳 리스트 정리하기",
        "맛집 리스트 만들기",
        "여행 예산 계산하기",
      ],
      folder: "여행",
    },
    {
      title: "읽을 책",
      body: "올해 읽고 싶은 책 목록 정리",
      extra: "읽고 나서 감상 기록에 남기기",
      tasks: ["책 목록 정리하기"],
      folder: "개인",
    },
    {
      title: "회의 메모",
      body: "프로젝트 진행 상황 및 다음 단계",
      extra: "이번 주 작업 일정 정리\n다음 회의에서 확인할 내용",
      tasks: [],
      folder: "업무",
    },
    {
      title: "아이디어",
      body: "새로운 기능에 대한 아이디어 모음",
      extra: "떠오른 생각을 자유롭게 적어 보세요.",
      tasks: [],
      folder: "개인",
    },
  ];
  seed.forEach((s, i) => {
    const base = createNote(s.title);
    const date = new Date(now - i * 3600000).toISOString();
    store.create({
      ...base,
      ...s,
      createdAt: date,
      updatedAt: date,
      tasks: s.tasks.map((text, j) => ({
        id: crypto.randomUUID(),
        text,
        done: i === 0 && j < 2,
      })),
    });
  });
  localStorage.setItem("archive.preview.v2.initialized", "1");
}
export function useNotes() {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
  ) as unknown as Note[];
}
export function useStorageError() {
  return useDataStatus().error;
}
