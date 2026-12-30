import { Fragment, memo, useEffect, useRef, useState } from "react";
import { openNoteWindow } from "../../lib/desktop";
import { noteSummary, type Note } from "../../lib/model";
import { useNoteFolders } from "../../lib/note-organization";
import { getNotes, updateNote, updateNotes, toggleNotePins, deletePermanently } from "../../lib/store";
import { IconButton, Menu, Modal, itemMenuPosition, type MenuItem } from "../../components/Controls";
import { Icon } from "../../components/Icon";

import { importOrDuplicateNote } from "./note-transfer-action";

const noteDateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" });
const noteTimeFormat = new Intl.DateTimeFormat("ko-KR", { timeStyle: "short" });

function NoteListView({
  notes,
  selected,
  onSelect,
  onCreate,
  onTransferComplete,
  title,
  notice,
  gallery = false,
}: {
  gallery?: boolean;
  notes: Note[];
  selected?: string;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onTransferComplete: (id: string) => void;
  title: string;
  notice: (message: string) => void;
}) {
  const list=useRef<HTMLDivElement>(null),sentinel=useRef<HTMLDivElement>(null);
  const [limit,setLimit]=useState(100);
  useEffect(()=>setLimit(100),[title]);
  useEffect(()=>{
    const index=notes.findIndex(note=>note.id===selected);
    if(index>=limit)setLimit(Math.ceil((index+1)/100)*100);
  },[selected,notes,limit]);
  useEffect(()=>{
    if(!sentinel.current||!list.current)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))setLimit(value=>Math.min(notes.length,value+100));},{root:list.current,rootMargin:"150px"});
    observer.observe(sentinel.current);return()=>observer.disconnect();
  },[limit,notes.length,title]);
  useEffect(()=>{
    if(selected)list.current?.querySelector<HTMLElement>(`[data-note-row="${CSS.escape(selected)}"]`)?.scrollIntoView({block:"nearest"});
  },[selected,limit]);
  const [menu, setMenu] = useState<{ x: number; y: number; note: Note } | null>(
    null,
  );
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const anchor = useRef<string | undefined>(undefined);
  const chosen = notes.filter((note) => selection.has(note.id));
  const [moveTarget, setMoveTarget] = useState<Note[] | null>(null);
  const [trashTarget, setTrashTarget] = useState<Note[] | null>(null);
  const folders = useNoteFolders().filter((folder) => folder.type === "folder");
  const legacyFolders = moveTarget ? [...new Set(getNotes()
    .filter((note) => !note.deleted && !note.folderId && note.folder &&
      !folders.some((folder) => folder.title === note.folder))
    .map((note) => note.folder))].sort((a, b) => a.localeCompare(b, "ko")) : [];
  function clearSelection() {
    anchor.current = undefined;
    setSelection(new Set());
  }
  function chooseAll() {
    anchor.current = selected ?? notes[0]?.id;
    setSelection(new Set(notes.map((note) => note.id)));
  }
  function selectRow(id: string, extend: boolean, toggle: boolean) {
    if (extend) {
      const from = notes.findIndex((note) => note.id === (anchor.current ?? selected));
      const to = notes.findIndex((note) => note.id === id);
      const start = from < 0 ? to : from;
      setSelection(new Set(notes.slice(Math.min(start, to), Math.max(start, to) + 1).map((note) => note.id)));
      anchor.current = notes[start]?.id;
    } else if (toggle) {
      const next = new Set(chosen.length ? chosen.map((note) => note.id) : selected && selected !== id ? [selected] : []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      anchor.current = id;
      setSelection(next);
    } else {
      clearSelection();
    }
    onSelect(id);
  }
  function changeNotes(targets: Note[], patch: Partial<Note>) {
    try {
      updateNotes(targets, patch);
      clearSelection();
    } catch (error) {
      notice(error instanceof Error ? error.message : String(error));
    }
  }
  async function changePins(targets: Note[]) {
    try {
      await toggleNotePins(targets);
      clearSelection();
    } catch (error) {
      notice(error instanceof Error ? error.message : String(error));
    }
  }
  const [deleteTargets, setDeleteTargets] = useState<Note[]>([]);
  function requestPurge(notes: Note[]) {
    const ids = new Set(notes.map((note) => note.id));
    const originals = getNotes().filter((note) => ids.has(note.id) && note.deleted);
    if (originals.length !== ids.size) {
      notice("휴지통 항목이 변경되었습니다. 목록에서 다시 선택하세요.");
      return;
    }
    setDeleteTargets(originals);
  }
  function selectionItems(targets: Note[]): MenuItem[] {
    const live = targets.filter((note) => !note.deleted);
    const deleted = targets.filter((note) => note.deleted);
    const unpin = live.every((note) => note.pinned);
    return [
      ...(live.length ? [
        { label: unpin ? "선택 메모 고정 해제" : "선택 메모 고정", action: () => void changePins(live) },
        { label: "폴더로 이동…", action: () => setMoveTarget(live) },
        { label: "최근 삭제된 항목으로 이동…", danger: true, action: () => setTrashTarget(live) },
      ] : []),
      ...(deleted.length ? [
        { label: "선택 메모 복원", action: () => changeNotes(deleted, { deleted: false }) },
        { label: "선택 메모 영구 삭제…", danger: true, action: () => requestPurge(deleted) },
      ] : []),
      { label: "전체 선택", shortcut: "Ctrl+A", action: chooseAll },
      { label: "선택 해제", action: clearSelection },
    ];
  }
  const importInput = useRef<HTMLInputElement>(null);
  const transfer = useRef(false);
  const [transferring, setTransferring] = useState(false);
  async function transferNote(file: File | Note) {
    if (transfer.current) return;
    transfer.current = true;
    setTransferring(true);
    try {
      const id = await importOrDuplicateNote(file);
      clearSelection();
      onTransferComplete(id);
      notice(file instanceof File ? "메모 파일을 가져왔습니다." : "메모를 복제했습니다.");
    } catch (error) {
      notice(error instanceof Error ? error.message : String(error));
    } finally {
      transfer.current = false;
      setTransferring(false);
    }
  }
  const [rename, setRename] = useState<Note | null>(null);
  const menuItems = (note: Note): MenuItem[] => selection.has(note.id) ? selectionItems(chosen) : [
    {
      label: "새 창 열기",
      icon: "window",
      action: () => {
        void openNoteWindow(note.id).catch((e) => notice(e.message));
      },
    },
    {
      label: note.pinned ? "고정 해제" : "메모 고정",
      action: () => void changePins([note]),
    },
    {
      label: "이름 변경",
      icon: "pencil",
      separator: true,
      action: () => setRename(note),
    },
    {
      label: note.favorite ? "즐겨찾기에서 제거" : "즐겨찾기에 추가",
      icon: "star",
      action: () => updateNote(note.id, { favorite: !note.favorite }),
    },
    ...(!note.deleted ? [{ label: "폴더로 이동…", action: () => setMoveTarget([note]) }] : []),
    ...(!note.deleted && !note.locked ? [{ label: "메모 복제", shortcut: "Ctrl+D", action: () => void transferNote(note) }] : []),
    { label: "전체 선택", shortcut: "Ctrl+A", action: chooseAll },
    {
      label: note.deleted ? "복원" : "최근 삭제된 항목으로 이동",
      icon: note.deleted ? "restore" : "trash",
      separator: true,
      action: () => updateNote(note.id, { deleted: !note.deleted }),
    },
    ...(note.deleted
      ? [
          {
            label: "영구 삭제",
            icon: "trash" as const,
            danger: true,
            action: () => requestPurge([note]),
          },
        ]
      : []),
  ];
  const today = new Date().toDateString();
  return (
    <section className="note-list-pane" aria-label="메모 목록">
      <header className="pane-heading">
        <div>
          <h1>{title}</h1>
          <p role="status">{notes.length}개의 메모{chosen.length > 0 && ` · ${chosen.length}개 선택`}</p>
        </div>
        <div className="note-list-actions">
          {chosen.length > 0 ? (
            <IconButton icon="ellipsis" label="선택 메모 관리" onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({ x: rect.left, y: rect.bottom, note: chosen[0] });
            }} />
          ) : (
            <>
              <IconButton icon="folder" label="메모 파일 가져오기" disabled={transferring}
                onClick={() => importInput.current?.click()} />
              <IconButton icon="compose" label="새 메모 작성" onClick={onCreate} className="new-note" />
            </>
          )}
        </div>
        <input ref={importInput} type="file" accept=".md,.markdown,.txt" hidden onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void transferNote(file);
        }} />
      </header>
      <div
        ref={list}
        className={`note-list ${gallery ? "notes-gallery" : ""}`}
        role="listbox"
        aria-label="메모 선택"
        aria-multiselectable="true"
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") {
            e.preventDefault();
            chooseAll();
            return;
          }
          if (e.key === "Escape" && chosen.length && !menu) {
            e.preventDefault();
            e.stopPropagation();
            clearSelection();
            return;
          }
          if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
          e.preventDefault();
          const focused = (e.target as HTMLElement).closest<HTMLElement>("[data-note-row]")?.dataset.noteRow;
          const idx = notes.findIndex((note) => note.id === (focused ?? selected));
          const next = notes[Math.max(0, Math.min(notes.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)))];
          if (!next) return;
          selectRow(next.id, e.shiftKey, false);
          requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-note-row="${CSS.escape(next.id)}"]`)?.focus());
        }}
      >
        {!notes.length && <div className="notes-no-results" role="presentation">
          <Icon name="note" scale="artwork"/><strong>표시할 메모가 없습니다</strong>
          <small>다른 폴더를 선택하거나 검색어를 확인하세요.</small>
        </div>}
        {notes.slice(0,limit).map((note,index) => {
          const summary = noteSummary(note);
          const updated = new Date(note.updatedAt);
          const formatted = Number.isFinite(updated.getTime())
            ? (updated.toDateString() === today ? noteTimeFormat : noteDateFormat).format(updated)
            : "";
          return (
            <Fragment key={note.id}>
              {((index===0 && note.pinned) || (index>0 && !!notes[index-1].pinned!==!!note.pinned)) &&
                <div className="note-list-group-title" role="presentation">{note.pinned?"고정된 메모":"기타 메모"}</div>}
              <button
                data-note-row={note.id}
                key={note.id}
                role="option"
                aria-selected={chosen.length ? selection.has(note.id) : note.id === selected}
                className={`note-row ${(chosen.length ? selection.has(note.id) : note.id === selected) ? "selected" : ""}`}
                onClick={(e) => selectRow(note.id, e.shiftKey, e.ctrlKey || e.metaKey)}
                onContextMenu={(e) => {
                  const position = itemMenuPosition(e);
                  if (position) setMenu({ ...position, note });
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey &&
                      e.key.toLowerCase() === "d" && !note.deleted && !note.locked && chosen.length < 2) {
                    e.preventDefault();
                    void transferNote(note);
                    return;
                  }
                  const position = itemMenuPosition(e);
                  if (position) setMenu({ ...position, note });
                }}
              >
                {!note.locked && note.cover?.startsWith("data:image/") && (
                  <div className="note-thumbnail">
                    <img src={note.cover} alt="" loading="lazy" />
                  </div>
                )}
                <div className="note-row-text">
                  <strong>
                    <span className="note-row-title">{summary.title}</span>
                    {note.favorite && <span role="img" aria-label="즐겨찾기"><Icon name="star" /></span>}
                  </strong>
                  <span className="note-row-preview">
                    {formatted && <time dateTime={updated.toISOString()}>{formatted}</time>}
                    <span>{note.locked ? "잠긴 메모" : summary.preview || (note.attachments?.length ? "첨부 파일" : "")}</span>
                  </span>
                </div>
              </button>
            </Fragment>
          );
        })}
        {notes.length>limit&&<div ref={sentinel} role="status" className="note-list-more">메모 더 불러오는 중…</div>}
      </div>
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.note)}
          restoreFocus
          onClose={() => setMenu(null)}
        />
      )}
      {moveTarget && (
        <Modal title="폴더로 이동" onClose={() => setMoveTarget(null)}>
          <form onSubmit={(e) => {
            e.preventDefault();
            const value = String(new FormData(e.currentTarget).get("folder"));
            const folder = folders.find((item) => `id:${item.id}` === value);
            const legacy = legacyFolders.find((name) => `name:${name}` === value);
            if (value && !folder && !legacy) return notice("폴더가 변경되었습니다. 다시 선택하세요.");
            changeNotes(moveTarget, { folder: folder?.title ?? legacy ?? "", folderId: folder?.id ?? "" });
            setMoveTarget(null);
          }}>
            <label>대상 폴더
              <select autoFocus name="folder">
                <option value="">폴더 없음</option>
                {folders.map((folder) => <option key={folder.id} value={`id:${folder.id}`}>{folder.title}</option>)}
                {legacyFolders.map((name) => <option key={name} value={`name:${name}`}>{name}</option>)}
              </select>
            </label>
            <footer><button className="primary">이동</button></footer>
          </form>
        </Modal>
      )}
      {trashTarget && (
        <Modal title="선택한 메모를 삭제할까요?" onClose={() => setTrashTarget(null)}>
          <p>{trashTarget.length}개 메모를 최근 삭제된 항목으로 옮깁니다.</p>
          <footer>
            <button onClick={() => setTrashTarget(null)}>취소</button>
            <button className="destructive" onClick={() => {
              changeNotes(trashTarget, { deleted: true });
              setTrashTarget(null);
            }}>삭제</button>
          </footer>
        </Modal>
      )}
      {rename && (
        <Modal title="이름 변경" onClose={() => setRename(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              updateNote(rename.id, {
                title: String(data.get("title")).trim(),
              });
              setRename(null);
            }}
          >
            <input
              autoFocus
              name="title"
              defaultValue={rename.title}
              aria-label="메모 이름"
              placeholder="비워 두면 본문 첫 줄 사용"
            />
            <footer>
              <button type="button" onClick={() => setRename(null)}>
                취소
              </button>
              <button className="primary">변경</button>
            </footer>
          </form>
        </Modal>
      )}
      {deleteTargets.length > 0 && (
        <Modal
          title="메모를 영구 삭제할까요?"
          onClose={() => setDeleteTargets([])}
        >
          <p>선택한 메모 {deleteTargets.length}개를 영구 삭제합니다. 동기화된 기기에도 반영됩니다.</p>
          <footer>
            <button onClick={() => setDeleteTargets([])}>취소</button>
            <button
              className="destructive"
              onClick={() => {
                try {
                  deletePermanently(deleteTargets);
                  clearSelection();
                  setDeleteTargets([]);
                } catch (error) {
                  notice(error instanceof Error ? error.message : String(error));
                  setDeleteTargets([]);
                }
              }}
            >
              영구 삭제
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}

export const NoteList = memo(NoteListView);
