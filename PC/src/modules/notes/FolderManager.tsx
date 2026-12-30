import { useState } from "react";
import { Modal } from "../../components/Controls";
import { getNotes, updateNote } from "../../lib/store";
import {
  saveNoteFolder,
  removeNoteFolder,
  type NoteFolder,
} from "../../lib/note-organization";
export function FolderManager({
  value,
  folders,
  onClose,
  notice,
}: {
  value?: NoteFolder;
  folders: NoteFolder[];
  onClose: () => void;
  notice: (v: string) => void;
}) {
  const [type, setType] = useState(value?.type ?? "folder");
  return (
    <Modal title={value ? "폴더 편집" : "새 폴더"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const f = new FormData(e.currentTarget),
              title = String(f.get("title")).trim(),
              tags = String(f.get("tags") ?? "")
                .split(/[ ,#]+/u)
                .filter(Boolean);
            saveNoteFolder(
              {
                title,
                type,
                parentId: String(f.get("parent") ?? ""),
                tags,
                match: f.get("match") === "any" ? "any" : "all",
                favorites: f.get("favorites") === "on",
                checklist: f.get("checklist") === "on",
                updatedAfter: String(f.get("after") ?? ""),
              },
              value?.id,
            );
            if (value)
              for (const n of getNotes().filter((n) => n.folderId === value.id))
                updateNote(n.id, { folder: title });
            onClose();
          } catch (error) {
            notice(String(error));
          }
        }}
      >
        <label>
          이름
          <input
            name="title"
            aria-label="폴더 이름"
            defaultValue={value?.title}
            required
          />
        </label>
        <label>
          종류
          <select
            aria-label="폴더 종류"
            value={type}
            onChange={(e) => setType(e.target.value as typeof type)}
          >
            <option value="folder">일반 폴더</option>
            <option value="smart">스마트 폴더</option>
          </select>
        </label>
        <label>
          상위 폴더
          <select name="parent" defaultValue={value?.parentId ?? ""}>
            <option value="">없음</option>
            {folders
              .filter((f) => f.id !== value?.id && f.type === "folder")
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
          </select>
        </label>
        {type === "smart" && (
          <>
            <label>
              태그
              <input
                name="tags"
                aria-label="스마트 폴더 태그"
                defaultValue={value?.tags.join(" ")}
                placeholder="여행 업무"
              />
            </label>
            <label>
              태그 조건
              <select name="match" defaultValue={value?.match ?? "all"}>
                <option value="all">모든 태그 포함</option>
                <option value="any">하나 이상의 태그 포함</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                name="favorites"
                defaultChecked={value?.favorites}
              />
              즐겨찾기만
            </label>
            <label>
              <input
                type="checkbox"
                name="checklist"
                defaultChecked={value?.checklist}
              />
              체크리스트가 있는 메모
            </label>
            <label>
              수정일 이후
              <input
                type="date"
                name="after"
                defaultValue={value?.updatedAfter}
              />
            </label>
          </>
        )}
        <footer>
          {value && (
            <button
              type="button"
              disabled={folders.some((f) => f.parentId === value.id)}
              onClick={() => {
                const parent = folders.find((f) => f.id === value.parentId);
                for (const n of getNotes().filter(
                  (n) => n.folderId === value.id,
                ))
                  updateNote(n.id, {
                    folder: parent?.title ?? "개인",
                    folderId: parent?.id ?? "",
                  });
                removeNoteFolder(value.id);
                onClose();
              }}
            >
              폴더 삭제
            </button>
          )}
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button className="primary">저장</button>
        </footer>
        {value && folders.some((f) => f.parentId === value.id) && (
          <p className="muted">하위 폴더를 먼저 옮겨 주세요.</p>
        )}
      </form>
    </Modal>
  );
}
