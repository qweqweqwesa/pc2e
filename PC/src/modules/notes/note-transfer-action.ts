import { beginExternalWrite, flushData } from "../../core/data-store";
import { discardNoteFile, duplicateNoteFile, noteFileOwner, type NoteAttachment } from "../../core/note-files";
import { repository } from "../../core/repository";
import { createNote, isNote, type Note } from "../../lib/model";
import { duplicateNoteDocument, noteFromFile } from "../../lib/note-transfer";
import { equalSnapshotValue } from "../../lib/snapshot-equality";
import { addNote, getNotes } from "../../lib/store";

export async function importOrDuplicateNote(file: File | Note): Promise<string> {
  const session = repository.session();
  const owner = noteFileOwner(session);
  const finish = beginExternalWrite();
  const copied: NoteAttachment[] = [];
  let enqueued = false;
  const checkScope = () => {
    if (repository.session().epoch !== session.epoch)
      throw Error("계정이 변경되었습니다. 작업을 다시 시작하세요.");
  };
  try {
    let note: Note;
    if (file instanceof File) {
      if (!/\.(md|markdown|txt)$/i.test(file.name)) throw Error("마크다운 또는 텍스트 파일을 선택하세요.");
      if (file.size > 350_000) throw Error("메모 파일은 350KB 이하여야 합니다.");
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      note = noteFromFile(file.name, text);
    } else {
      const originalId = file.id;
      const original = getNotes().find((note) => note.id === originalId);
      if (!original) throw Error("복제할 메모가 목록에서 사라졌습니다.");
      file = original;
      if (file.locked || file.deleted) throw Error("잠금을 풀거나 복원한 다음 복제하세요.");
      const ids = new Map<string, string>();
      for (const attachment of file.attachments ?? []) {
        checkScope();
        const next = await duplicateNoteFile(attachment, owner);
        copied.push(next);
        ids.set(attachment.id, next.id);
      }
      const fresh = createNote();
      note = { ...structuredClone(file), id: fresh.id, title: `${file.title.slice(0, 395)} 복사`,
        createdAt: fresh.createdAt, updatedAt: fresh.updatedAt, deleted: false,
        attachments: copied, bodyDocument: duplicateNoteDocument(file.bodyDocument, ids, file.id, fresh.id) };
      // Cached native-editor fields reference the original document or file IDs.
      const payload = note as Note & { iosEditor?: unknown; iosPhotoIds?: unknown };
      delete payload.iosEditor;
      delete payload.iosPhotoIds;
    }
    checkScope();
    if (!(file instanceof File)) {
      const originalId = file.id;
      const original = getNotes().find((item) => item.id === originalId);
      if (!equalSnapshotValue(original, file))
        throw Error("복제 중 원본 메모나 첨부가 변경되었습니다. 다시 시도하세요.");
    }
    if (!isNote(note) || new TextEncoder().encode(JSON.stringify(note)).length > 700_000)
      throw Error("메모가 저장 가능한 크기나 형식을 벗어났습니다.");
    addNote(note);
    enqueued = true;
    finish();
    await flushData();
    checkScope();
    return note.id;
  } catch (error) {
    if (!enqueued) await Promise.allSettled(copied.map((file) => discardNoteFile(file, owner)));
    throw error;
  } finally {
    finish();
  }
}
