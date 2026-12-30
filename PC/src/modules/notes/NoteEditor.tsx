import {NoteConnections} from "./NoteConnections";
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { IconButton, Menu, Modal } from "../../components/Controls";
import { Icon } from "../../components/Icon";
import { beginExternalWrite, flushData } from "../../core/data-store";
import { discardNoteFile, noteFileOwner, storeNoteFile, type NoteAttachment } from "../../core/note-files";
import { repository } from "../../core/repository";
import { openNoteWindow } from "../../lib/desktop";
import type { Note } from "../../lib/model";
import { lockNote } from "../../lib/note-crypto";
import { useNoteSpellcheck } from "../../lib/note-input";
import { useNoteFolders } from "../../lib/note-organization";
import { photoReferences, safeNoteLink } from "../../lib/rich-document";
import { addNote, getNotes, toggleNotePins, updateNote } from "../../lib/store";
import { AttachmentCard, CameraDialog, RecordingDialog, SketchDialog } from "./Attachments";
import { FormatPopover } from "./FormatPopover";
import { LockedNote } from "./LockedNote";
import { exportNote, FindReplace, NoteMath } from "./NoteTools";
import { RichBody, type TableMenu } from "./RichBody";
import { insertNotesTable, tableActions } from "./table-actions";

const PdfViewer = lazy(() => import("./PdfViewer"));

function AutoTextarea({
  value,
  onChange,
  label,
  className = "",
  placeholder = "",
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  className?: string;
  placeholder?: string;
}) {
  const spellcheck=useNoteSpellcheck();
  const ref = useRef<HTMLTextAreaElement>(null);
  const resize = (el: HTMLTextAreaElement | null) => {
    if (el) {
      el.style.height = "0px";
      el.style.height = `${el.scrollHeight}px`;
    }
  };
  return (
    <textarea
      spellCheck={spellcheck}
      autoCorrect="off"
      ref={(el) => {
        ref.current = el;
        resize(el);
      }}
      rows={1}
      className={`editable-text ${className}`}
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
        resize(e.currentTarget);
      }}
    />
  );
}
function NoteEditorView({
  blank = false,
  note,
  notice,
}: {
  note?: Note;
  blank?: boolean;
  notice: (message: string) => void;
}) {
  // Short-lived undo snapshots avoid writing unlocked note text to a second store.
  const revisions=useRef<{at:number;value:Pick<Note,"body"|"bodyDocument"|"title">;files:string}[]>([]);
  const [titleEditor,setTitleEditor]=useState<string>();
  const [related,setRelated]=useState(false);
  const [historyOpen,setHistoryOpen]=useState(false);
  const epoch=repository.session().epoch;
  useEffect(()=>{
    revisions.current=[];
    setRelated(false);
    setHistoryOpen(false);
  },[note?.id,!!note?.locked,epoch]);
  const remember=(n:Note,force=false)=>{
    if(n.locked||n.deleted)return;
    const at=Date.now();
    if(!force && revisions.current.length && at-revisions.current[0].at<30000)return;
    revisions.current.unshift({at,value:{title:n.title,body:n.body,bodyDocument:n.bodyDocument??null},
      files:JSON.stringify((n.attachments??[]).map(f=>f.id))});
    revisions.current.length=Math.min(12,revisions.current.length);
  };
  const noteFolders = useNoteFolders();
  const spellcheck=useNoteSpellcheck();
  const [morePage,setMorePage]=useState<"main"|"document"|"organize"|"export">("main");
  const currentNoteId=useRef(note?.id);currentNoteId.current=note?.id;
  const [styleMenu, setStyleMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [findDialog, setFindDialog] = useState(false),
    [mathDialog, setMathDialog] = useState(false);
  const [lockDialog, setLockDialog] = useState(false),
    [lockBusy, setLockBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [pdfAttachment, setPdfAttachment] = useState<NoteAttachment | null>(
    null,
  );
  const [markup, setMarkup] = useState<
    NoteAttachment | null
  >(null);
  const [camera, setCamera] = useState(false);
  const [manageAttachments,setManageAttachments]=useState(false);
  const [pendingPhoto,setPendingPhoto]=useState<{editor:Editor;doc:Editor["state"]["doc"];selection:Editor["state"]["selection"];noteId:string;epoch:string;attachment:NoteAttachment;body:string;document:Note["bodyDocument"]}|null>(null);
  const inlinePhotos=useMemo(()=>photoReferences(note?.bodyDocument),[note?.bodyDocument]);
  const [recordAudio, setRecordAudio] = useState(false),
    [sketch, setSketch] = useState(false);
  const [mediaMenu, setMediaMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [internalLink, setInternalLink] = useState(false);
  const [targetNote, setTargetNote] = useState("");
  const [tagsDialog, setTagsDialog] = useState(false);
  const [folderDialog, setFolderDialog] = useState(false);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [attachment, setAttachment] = useState<{
    editor: Editor;
    noteId: string;
    from: number;
    to: number;
    doc: unknown;
    text: string;
    href: string;
  } | null>(null);
  const [activeEditor, setActiveEditor] = useState<{
    id: string;
    editor: Editor;
  } | null>(null);
  const [tableMenu, setTableMenu] = useState<{
    kind: TableMenu;
    x: number;
    y: number;
  } | null>(null);
  const editor =
    activeEditor &&
    activeEditor.id === note?.id &&
    !activeEditor.editor.isDestroyed
      ? activeEditor.editor
      : null;
  useEffect(() => {
    setStyleMenu(null);
    setMore(null);
    setAttachment(null);
    setTableMenu(null);
    setFolderDialog(false);
    setTagsDialog(false);
    setInternalLink(false);
    setFindDialog(false);
    setMathDialog(false);
    setLockDialog(false);
    setMediaMenu(null);
    setRecordAudio(false);
    setSketch(false);
    setCamera(false);setManageAttachments(false);setPendingPhoto(null);
    setMarkup(null);
    setPdfAttachment(null);
  }, [note?.id]);
  const openLink = () => {
    if (!editor || !note) return;
    if (editor.isActive("link"))
      editor.chain().focus().extendMarkRange("link").run();
    const { from, to } = editor.state.selection;
    setAttachment({
      editor,
      noteId: note.id,
      from,
      to,
      doc: editor.state.doc,
      text: editor.state.doc.textBetween(from, to),
      href: editor.getAttributes("link").href ?? "",
    });
  };
  const persist = (target: Note, patch: Partial<Note>, base: Partial<Note>) => {
    if (epoch !== repository.session().epoch) throw Error("계정이 변경되었습니다.");
    if (blank && !getNotes().some(n => n.id === target.id)) {
      addNote({...target,...patch,updatedAt:new Date().toISOString()});
    } else updateNote(target.id,patch,base);
  };
  const save = (patch: Partial<Note>, base?: Partial<Note>) => {
    if (note)
      try {
        if("title" in patch||"body" in patch)remember(note);
        persist(note, patch, base ? { ...note, ...base } : note);
      } catch (e) {
        notice((e as Error).message);
      }
  };
  const addFile = async (file: File) => {
    if (!note) return;
    if (
      (getNotes().find((n) => n.id === note.id)?.attachments?.length ?? 0) >=
      100
    )
      throw Error("메모에는 최대 100개의 파일을 첨부할 수 있습니다.");
    if (blank) persist(note,{},note);
    const baseline=getNotes().find(n=>n.id===note.id);
    const insertion=editor&&!editor.isDestroyed&&baseline?{editor,doc:editor.state.doc,selection:editor.state.selection,noteId:note.id,body:baseline.body,document:baseline.bodyDocument}:null;
    const session = repository.session(),
      done = beginExternalWrite();
    let copied: NoteAttachment | undefined,
      attached = false;
    try {
      const attachment = await storeNoteFile(file, noteFileOwner(session));
      copied = attachment;
      if (repository.session().epoch !== session.epoch)
        throw Error("계정이 변경되었습니다. 첨부를 다시 선택하세요.");
      const current = getNotes().find((n) => n.id === note.id);
      if (!current || current.deleted) throw Error("메모가 삭제되었습니다.");
      if (current.locked)
        throw Error("잠긴 메모에는 파일을 첨부할 수 없습니다.");
      if ((current.attachments?.length ?? 0) >= 100)
        throw Error("메모에는 최대 100개의 파일을 첨부할 수 있습니다.");
      updateNote(
        note.id,
        {
          attachments: [...(current.attachments ?? []), attachment],
        },
        current,
      );
      attached = true;
      if(attachment.mime.startsWith("image/") && insertion && currentNoteId.current===insertion.noteId){
        setPendingPhoto({...insertion,attachment,epoch:session.epoch});
      }
    } finally {
      if (copied && !attached)
        await discardNoteFile(copied, noteFileOwner(session)).catch(() => {});
      done();
    }
  };
  useEffect(()=>{
    const pending=pendingPhoto;if(!pending)return;
    if(repository.session().epoch!==pending.epoch || note?.id!==pending.noteId || pending.editor.isDestroyed){setPendingPhoto(null);return;}
    if(!note.attachments?.some(file=>file.id===pending.attachment.id))return;
    setPendingPhoto(null);
    if(note.deleted || note.locked || !pending.editor.state.doc.eq(pending.doc) || note.body!==pending.body || JSON.stringify(note.bodyDocument??null)!==JSON.stringify(pending.document??null)){
      notice("사진을 첨부했습니다. 편집 내용이 바뀌어 본문 위치는 유지했습니다. 첨부 파일 관리에서 삽입하세요.");return;
    }
    const ok=pending.editor.chain().focus().setTextSelection({from:pending.selection.from,to:pending.selection.to}).insertContent({type:"photo",attrs:{attachmentId:pending.attachment.id,label:pending.attachment.name}}).run();
    if(!ok)notice("사진을 첨부했습니다. 첨부 파일 관리에서 본문에 삽입할 수 있습니다.");
  },[pendingPhoto,note,editor]);
  const attachmentCard=(attachment:NoteAttachment)=>(
          <AttachmentCard
            key={attachment.id}
            attachment={attachment}
            owner={noteFileOwner(repository.session())}
            notice={notice}
            onInsert={attachment.mime.startsWith("image/")?()=>{if(editor&&!editor.isDestroyed)editor.chain().focus().insertContent({type:"photo",attrs:{attachmentId:attachment.id,label:attachment.name}}).run();}:undefined}
            onMarkup={() => setMarkup(attachment)}
            onOpenPdf={() => setPdfAttachment(attachment)}
            remove={() =>
              save({
                attachments: note?.attachments?.filter(
                  (a) => a.id !== attachment.id,
                ),
              })
            }
          />
  );
  if (!note)
    return (
      <main className="editor-pane" aria-label="메모 본문"/>
    );
  if (note.locked)
    return <LockedNote key={note.id} note={note} notice={notice} />;
  return (
    <main className="editor-pane" key={note.id} spellCheck={spellcheck} autoCorrect="off"
      onKeyDownCapture={(e) => {
        if (!editor || e.nativeEvent.isComposing || e.altKey || e.shiftKey ||
            !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "f" ||
            !(e.target instanceof Node) || !editor.view.dom.contains(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        setFindDialog(true);
      }}>
      {related&&<NoteConnections key={epoch+note.id} note={note} close={()=>setRelated(false)}
        restore={value=>{remember(note,true);save(value);setRelated(false)}} notice={notice}/>}
      {historyOpen&&<Modal title="이번 편집의 이전 버전" onClose={()=>setHistoryOpen(false)}>
        <p>제목과 본문을 편집할 때 30초 간격으로 최대 12개를 보관합니다. 다른 메모로 이동하거나 잠그면 지워집니다.</p>
        {!revisions.current.length&&<p>아직 저장된 버전이 없습니다.</p>}
        {revisions.current.map((r,index)=><details key={r.at+"-"+index}>
          <summary>{new Date(r.at).toLocaleTimeString()} · {r.value.title||"제목 없음"}</summary>
          <p>{r.value.body.slice(0,800)}</p>
          <button disabled={note.deleted} onClick={()=>{
            if(r.files!==JSON.stringify((note.attachments??[]).map(f=>f.id))){
              notice("첨부 목록이 달라 복원할 수 없습니다.");return;
            }
            remember(note,true);save(r.value);setHistoryOpen(false);
          }}>이 제목과 본문으로 복원</button>
        </details>)}
      </Modal>}
      <div className="editor-toolbar" role="toolbar" aria-label="메모 편집">
        <div
          className="editor-tools"
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).closest("button")) e.preventDefault();
          }}
        >
          <button
            className="icon-button typography-button"
            aria-label="텍스트 스타일"
            title="텍스트 스타일"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              if (editor)
                setStyleMenu(styleMenu ? null : { x: r.left, y: r.bottom + 6 });
            }}
          >
            Aa
          </button>
          <IconButton
            icon="checklist"
            label="체크리스트 추가"
            onClick={() => editor?.chain().focus().toggleTaskList().run()}
          />
          <IconButton
            icon="table"
            label="표 추가"
            onClick={() => {
              if (!editor) return;
              if (editor.isActive("table")) {
                const r = document
                  .querySelector('.editor-tools [aria-label="표 추가"]')!
                  .getBoundingClientRect();
                setTableMenu({ kind: "table", x: r.left, y: r.bottom + 6 });
              } else insertNotesTable(editor);
            }}
          />
          <IconButton icon="link" label="링크 삽입" onClick={openLink} />
          <IconButton
            icon="photo"
            label="사진과 첨부"
            onClick={() => {
              const r = document
                .querySelector('.editor-tools [aria-label="사진과 첨부"]')!
                .getBoundingClientRect();
              setMediaMenu({ x: r.left, y: r.bottom + 6 });
            }}
          />
          <button
            className="icon-button"
            aria-label="메모 더보기"
            title="메모 더보기"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMorePage("main");setMore({ x: r.right - 220, y: r.bottom + 6 });
            }}
          >
            <Icon name="ellipsis" />
          </button>
        </div>
      </div>
      {note.deleted && (
        <div className="trash-banner">
          최근 삭제된 메모입니다.
          <button onClick={() => save({ deleted: false })}>복원</button>
        </div>
      )}
      <article
        className={`note-document ${!note.title ? "first-line-note" : ""} ${note.deleted ? "is-deleted" : ""}`}
        style={
          { "--document-size": `${note.fontSize}px` } as React.CSSProperties
        }
      >
        {(note.title !== "" || titleEditor===note.id) && <input
          onFocus={()=>setTitleEditor(note.id)} onBlur={()=>setTitleEditor(undefined)}
          className="document-title"
          aria-label="메모 제목"
          value={note.title}
          onChange={(e) => save({ title: e.target.value })}
          placeholder="제목"
        />}
        <time className="document-date">
          {new Date(note.createdAt).toLocaleString("ko-KR", {
            year: "numeric",
            month: "long",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </time>
        <RichBody
          key={note.id}
          note={note}
          onReady={(value) =>
            {setActiveEditor(value ? { id: note.id, editor: value } : null); if(blank && value) value.commands.focus("start");}
          }
          onChange={save}
          onLink={openLink}
          notice={notice}
          onTableMenu={(kind, x, y) => setTableMenu({ kind, x, y })}
        />
        {(note.attachments??[]).filter(file=>!inlinePhotos.has(file.id)).map(attachmentCard)}
        {note.tasks.length > 0 && (
          <section className="document-section">
            <h2>할 일 목록 · {note.tasks.filter(task=>task.done).length}/{note.tasks.length}</h2>
            <progress aria-label="할 일 완료율" max={note.tasks.length} value={note.tasks.filter(task=>task.done).length}/>
            <div className="checklist">
              {note.tasks.map((task, i) => (
                <div className="task-row" key={task.id}>
                  <button
                    className={`task-check ${task.done ? "checked" : ""}`}
                    aria-label={`${task.text} ${task.done ? "완료 취소" : "완료"}`}
                    aria-pressed={task.done}
                    onClick={() =>
                      save({
                        tasks: note.tasks.map((t) =>
                          t.id === task.id ? { ...t, done: !t.done } : t,
                        ),
                      })
                    }
                  >
                    {task.done && <Icon name="checkmark" />}
                  </button>
                  <input
                    aria-label={`할 일 ${i + 1}`}
                    value={task.text}
                    onChange={(e) =>
                      save({
                        tasks: note.tasks.map((t) =>
                          t.id === task.id ? { ...t, text: e.target.value } : t,
                        ),
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        save({
                          tasks: [
                            ...note.tasks.slice(0, i + 1),
                            { id: crypto.randomUUID(), text: "", done: false },
                            ...note.tasks.slice(i + 1),
                          ],
                        });
                      }
                      if (e.key === "Backspace" && !task.text) {
                        e.preventDefault();
                        save({
                          tasks: note.tasks.filter((t) => t.id !== task.id),
                        });
                      }
                    }}
                  />
                  <button
                    className="remove-task"
                    aria-label={`할 일 ${i + 1} 삭제`}
                    onClick={() =>
                      save({
                        tasks: note.tasks.filter((t) => t.id !== task.id),
                      })
                    }
                    data-icon-button=""
                  >
                    <Icon name="xmark" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
        {note.extra && (
          <section className="document-section">
            <h2>추가 메모</h2>
            <div className="extra-notes">
              <AutoTextarea
                label="추가 메모"
                value={note.extra}
                onChange={(extra) => save({ extra })}
                placeholder="추가할 내용을 입력하세요."
              />
            </div>
          </section>
        )}
      </article>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void (async () => {
            for (const file of files) await addFile(file);
          })().catch((error) => notice(String(error)));
        }}
      />
      {manageAttachments&&<Modal title="첨부 파일" onClose={()=>setManageAttachments(false)}><p className="muted">본문에서 사진을 지워도 파일은 여기에 남습니다.</p>{(note.attachments??[]).map(attachmentCard)}</Modal>}
      {mediaMenu && (
        <Menu
          {...mediaMenu}
          onClose={() => setMediaMenu(null)}
          items={[
            {
              label: "사진 또는 파일 첨부",
              action: () => fileInput.current?.click(),
            },
            { label: "오디오 녹음", action: () => setRecordAudio(true) },
            { label: "스케치 추가", action: () => setSketch(true) },
            { label: "카메라로 촬영", action: () => setCamera(true) },
            {
              label: "표지 변경",
              separator: true,
              action: () => document.getElementById("note-image")?.click(),
            },
          ]}
        />
      )}
      {recordAudio && (
        <RecordingDialog
          notice={notice}
          onClose={() => setRecordAudio(false)}
          onSave={addFile}
        />
      )}
      {camera && (
        <CameraDialog
          onClose={() => setCamera(false)}
          onSave={addFile}
          notice={notice}
        />
      )}
      {pdfAttachment && (
        <Suspense
          fallback={
            <Modal title="PDF" onClose={() => setPdfAttachment(null)}>
              <p role="status">PDF 뷰어를 여는 중…</p>
            </Modal>
          }
        >
          <PdfViewer
            attachment={pdfAttachment}
            owner={noteFileOwner(repository.session())}
            notice={notice}
            onClose={() => setPdfAttachment(null)}
            onSave={addFile}
          />
        </Suspense>
      )}
      {markup && (
        <SketchDialog
          background={markup}
          owner={noteFileOwner(repository.session())}
          onClose={() => setMarkup(null)}
          onSave={addFile}
          notice={notice}
        />
      )}
      {sketch && (
        <SketchDialog
          notice={notice}
          onClose={() => setSketch(false)}
          onSave={addFile}
        />
      )}
      <input
        id="note-image"
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (file.size > 2 * 1024 * 1024) {
            notice("표지는 2MB 이하의 이미지를 선택해 주세요.");
            return;
          }
          const reader = new FileReader();
          reader.onload = () => save({ cover: String(reader.result) });
          reader.readAsDataURL(file);
          e.target.value = "";
        }}
      />
      {styleMenu && editor && (
        <FormatPopover
          editor={editor}
          {...styleMenu}
          onClose={() => setStyleMenu(null)}
          fontSize={note.fontSize}
          onFontSize={(fontSize) => save({ fontSize })}
        />
      )}
      {tableMenu && editor && (
        <Menu
          {...tableMenu}
          onClose={() => setTableMenu(null)}
          items={tableActions(editor, tableMenu.kind)}
        />
      )}
      {more && (
        <Menu
          {...more}
          onClose={() => setMore(null)}
          items={morePage==="main"?[
            {label:"제목 편집",action:()=>{setTitleEditor(note.id); requestAnimationFrame(()=>document.querySelector<HTMLInputElement>(".document-title")?.focus());}},
              {label:"메모 정보와 정리",action:()=>{setMorePage("organize");setMore(more);}},
            {label:"문서 도구",action:()=>{setMorePage("document");setMore(more);}},
            {label:"내보내기와 새 창",action:()=>{setMorePage("export");setMore(more);}},
            {label:"백업 버전 · 연결된 메모 · 일정",action:()=>setRelated(true)},
            {label:"이번 편집의 이전 버전",action:()=>setHistoryOpen(true)},
            {label:"첨부 파일 관리",action:()=>setManageAttachments(true)},
            {label:"찾기 및 바꾸기",shortcut:"Ctrl+F",action:()=>setFindDialog(true)},
            {label:note.deleted?"복원":"메모 삭제",icon:"trash",danger:!note.deleted,separator:true,action:()=>save({deleted:!note.deleted})},
          ]:[
            {label:"뒤로",icon:"back",action:()=>{setMorePage("main");setMore(more);}},
            ...(morePage==="organize"?[
              {label:note.favorite?"즐겨찾기에서 제거":"즐겨찾기에 추가",icon:"star" as const,action:()=>save({favorite:!note.favorite})},
              {label:note.pinned?"고정 해제":"메모 고정",action:()=>blank ? save({pinned:true}) : void toggleNotePins([note]).catch((error)=>notice(error instanceof Error ? error.message : String(error)))},
              {label:"폴더 변경",icon:"folder" as const,action:()=>setFolderDialog(true)},
              {label:"태그 편집",action:()=>setTagsDialog(true)},
              {label:"메모 잠금",action:()=>setLockDialog(true)},
            ]:morePage==="document"?[
              ...([ ["blocks","블록 삽입 및 작업"],["templates","템플릿 삽입"],["outline","문서 목차"],["links","연결된 메모"] ] as const).map(([kind,label])=>({label,action:()=>window.dispatchEvent(new CustomEvent("archive:note-tools",{detail:{noteId:note.id,kind,x:more.x,y:more.y}}))})),
              {label:"수식 계산",action:()=>setMathDialog(true)},
              {label:"메모 또는 섹션 링크",action:()=>{setTargetNote(note.id);setInternalLink(true);}},
            ]:[
              {label:"새 창 열기",icon:"window" as const,action:()=>{if(blank) {notice("내용을 먼저 입력하세요.");return;} void openNoteWindow(note.id).catch(e=>notice(e.message));}},
              {label:"인쇄 / PDF 저장",action:()=>window.print()},
              ...([ ["text","텍스트로 내보내기"],["markdown","Markdown으로 내보내기"],["html","HTML로 내보내기"] ] as const).map(([format,label])=>({label,action:()=>{if(editor)exportNote(note,editor,format);}})),
            ]),
          ]}
        />
      )}
      {findDialog && editor && (
        <FindReplace
          editor={editor}
          notice={notice}
          onClose={() => setFindDialog(false)}
        />
      )}
      {mathDialog && editor && (
        <NoteMath
          editor={editor}
          notice={notice}
          onClose={() => setMathDialog(false)}
        />
      )}
      {lockDialog && (
        <Modal
          title="메모 잠금"
          onClose={() => {
            if (!lockBusy) setLockDialog(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget),
                password = String(data.get("password"));
              if (password !== data.get("confirm")) {
                notice("암호가 일치하지 않습니다.");
                return;
              }
              const epoch = repository.session().epoch;
              setLockBusy(true);
              const done = beginExternalWrite();
              void (async () => {
                const patch = await lockNote(note, password);
                if (epoch !== repository.session().epoch)
                  throw Error("계정이 변경되었습니다.");
                persist(note, patch, note);
                done();
                await flushData();
                if ("__TAURI_INTERNALS__" in window) {
                  const { invoke } = await import("@tauri-apps/api/core");
                  await invoke("core_private_checkpoint", { session: epoch });
                }
                setLockDialog(false);
                notice("메모를 잠갔습니다.");
              })()
                .catch((error) => notice(String(error)))
                .finally(() => {
                  done();
                  setLockBusy(false);
                });
            }}
          >
            <p>
              암호를 잊으면 내용을 복구할 수 없습니다. 태그·파일 첨부 메모는
              현재 잠금을 지원하지 않습니다.
            </p>
            <input
              name="password"
              type="password"
              minLength={8}
              aria-label="새 메모 암호"
              required
              autoComplete="new-password"
            />
            <input
              name="confirm"
              type="password"
              aria-label="메모 암호 확인"
              required
              autoComplete="new-password"
            />
            <footer>
              <button disabled={lockBusy} className="primary">
                {lockBusy ? "잠그는 중…" : "잠그기"}
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {internalLink && editor && (
        <Modal
          title="메모 또는 섹션 링크"
          onClose={() => setInternalLink(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget),
                target = getNotes().find((n) => n.id === targetNote);
              if (!target) return;
              const label = String(data.get("label") ?? "").trim(),
                headingId = String(data.get("heading") ?? "");
              editor
                .chain()
                .focus()
                .insertContent({
                  type: "noteReference",
                  attrs: {
                    noteId: target.id,
                    headingId: headingId || null,
                    label: label || target.title || "제목 없음",
                    autoTitle: !label && !headingId,
                  },
                })
                .run();
              setInternalLink(false);
            }}
          >
            <label>
              메모
              <select
                aria-label="연결할 메모"
                value={targetNote}
                onChange={(e) => setTargetNote(e.target.value)}
              >
                {getNotes()
                  .filter((n) => !n.deleted)
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title || "제목 없음"}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              섹션
              <select aria-label="연결할 섹션" name="heading">
                <option value="">메모 전체</option>
                {getNotes()
                  .find((n) => n.id === targetNote)
                  ?.bodyDocument?.content?.filter(
                    (n) => n.type === "heading" && n.attrs?.id,
                  )
                  .map((n) => (
                    <option
                      key={String(n.attrs?.id)}
                      value={String(n.attrs?.id)}
                    >
                      {n.content?.map((t) => t.text ?? "").join("")}
                    </option>
                  ))}
              </select>
            </label>
            <input
              name="label"
              aria-label="내부 링크 텍스트"
              placeholder="메모 제목 사용"
            />
            <footer>
              <button className="primary">삽입</button>
            </footer>
          </form>
        </Modal>
      )}
      {tagsDialog && (
        <Modal title="태그 편집" onClose={() => setTagsDialog(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const tags = [
                ...new Set(
                  String(new FormData(e.currentTarget).get("tags"))
                    .split(/[\s,，#]+/u)
                    .filter(Boolean),
                ),
              ];
              if (tags.length > 64 || tags.some((t) => t.length > 64)) {
                notice("태그는 각각 64자, 64개 이하여야 합니다.");
                return;
              }
              save({ tags });
              setTagsDialog(false);
            }}
          >
            <input
              autoFocus
              aria-label="메모 태그"
              name="tags"
              defaultValue={note.tags?.join(" ")}
              placeholder="여행 업무"
            />
            <footer>
              <button className="primary">저장</button>
            </footer>
          </form>
        </Modal>
      )}
      {folderDialog && (
        <Modal title="폴더 변경" onClose={() => setFolderDialog(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name =
                String(new FormData(e.currentTarget).get("folder")).trim() ||
                "개인";
              const folder = noteFolders.find(
                (f) => f.type === "folder" && f.title === name,
              );
              save({
                folder: name,
                folderId: folder?.id ?? "",
              });
              setFolderDialog(false);
            }}
          >
            <input
              autoFocus
              name="folder"
              list="note-folder-options"
              defaultValue={note.folder}
              aria-label="폴더 이름"
              required
            />
            <datalist id="note-folder-options">
              {noteFolders
                .filter((f) => f.type === "folder")
                .map((f) => (
                  <option key={f.id} value={f.title} />
                ))}
            </datalist>
            <footer>
              <button className="primary">저장</button>
            </footer>
          </form>
        </Modal>
      )}
      {attachment && (
        <Modal title="링크 편집" onClose={() => setAttachment(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const href = safeNoteLink(
                String(new FormData(e.currentTarget).get("url")),
              );
              const label = String(
                new FormData(e.currentTarget).get("label"),
              ).trim();
              if (!href) {
                notice("http 또는 https 링크를 입력하세요.");
                return;
              }
              if (
                attachment.editor !== editor ||
                attachment.noteId !== note.id ||
                editor.state.doc !== attachment.doc
              ) {
                notice(
                  "본문이 변경되었습니다. 링크를 추가할 위치를 다시 선택하세요.",
                );
                setAttachment(null);
                return;
              }
              const range = { from: attachment.from, to: attachment.to };
              if (attachment.text && label === attachment.text)
                editor
                  .chain()
                  .focus()
                  .setTextSelection(range)
                  .setLink({ href })
                  .run();
              else
                editor
                  .chain()
                  .focus()
                  .insertContentAt(range, {
                    type: "text",
                    text: label || href,
                    marks: [{ type: "link", attrs: { href } }],
                  })
                  .run();
              setAttachment(null);
            }}
          >
            <label>
              링크 주소
              <input
                name="url"
                type="url"
                autoFocus
                placeholder="https://"
                aria-label="링크 주소"
                defaultValue={attachment.href}
                required
              />
            </label>
            <label>
              표시할 텍스트
              <input
                name="label"
                aria-label="링크 텍스트"
                defaultValue={attachment.text}
                placeholder="링크 주소 사용"
              />
            </label>
            <footer>
              {attachment.href && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      editor &&
                      editor === attachment.editor &&
                      editor.state.doc === attachment.doc
                    )
                      editor
                        .chain()
                        .focus()
                        .setTextSelection({
                          from: attachment.from,
                          to: attachment.to,
                        })
                        .unsetLink()
                        .run();
                    setAttachment(null);
                  }}
                >
                  링크 제거
                </button>
              )}
              <button type="button" onClick={() => setAttachment(null)}>
                취소
              </button>
              <button className="primary">확인</button>
            </footer>
          </form>
        </Modal>
      )}
    </main>
  );
}

export const NoteEditor = memo(NoteEditorView);
