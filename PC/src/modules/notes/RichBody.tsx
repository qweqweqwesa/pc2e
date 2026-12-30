import { useNoteSpellcheck } from "../../lib/note-input";
import { BlockTools } from "./BlockTools";
import kitMetrics from "../../design/apple-kit-measurements.json";
import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { NotePhoto, NotesHeading, NoteReference } from "./NotesExtensions";
import StarterKit from "@tiptap/starter-kit";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import {
  CellSelection,
  addRowAfter,
  goToNextCell,
  moveTableRow,
  moveTableColumn,
} from "@tiptap/pm/tables";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import {
  highlightColors,
  isRichDocument,
  noteDocument,
  richText,
  safeNoteLink,
  type RichNode,
} from "../../lib/rich-document";
import type { Note } from "../../lib/model";
import { openExternal } from "../../lib/desktop";
import { Icon } from "../../components/Icon";
export type TableMenu = "row" | "column" | "table";
export function RichBody({
  note,
  onReady,
  onChange,
  onLink,
  onTableMenu,
  notice,
  readOnly = false,
}: {
  note: Note;
  readOnly?: boolean;
  onReady: (editor: Editor | null) => void;
  onChange: (patch: Partial<Note>, base: Partial<Note>) => void;
  onLink: () => void;
  onTableMenu: (kind: TableMenu, x: number, y: number) => void;
  notice: (message: string) => void;
}) {
  const spellcheck=useNoteSpellcheck();
  const latest = useRef({
    note,
    onReady,
    onChange,
    onLink,
    onTableMenu,
    notice,
  });
  latest.current = { note, onReady, onChange, onLink, onTableMenu, notice };
  const tableDrag = useRef<{
    kind: "row" | "column";
    from: number;
    doc: unknown;
    pos: number;
  } | null>(null);
  const base = useRef<Partial<Note>>({
    body: note.body,
    bodyDocument: note.bodyDocument,
  });
  const [cell, setCell] = useState<{
    left: number;
    top: number;
    column: number;
    row: number;
  } | null>(null);
  const validated = useRef(new WeakMap<object,RichNode>());
  const editor = useEditor({
    // Create after the component mounts; StrictMode may discard the first render.
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        codeBlock:{HTMLAttributes:{spellcheck:"false"}},
        code:{HTMLAttributes:{spellcheck:"false"}},
        heading: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          protocols: ["http", "https"],
          isAllowedUri: (url) => !!safeNoteLink(url),
          HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
        },
      }),
      NotesHeading,
      NoteReference,
      NotePhoto.configure({noteId:note.id}),
      TaskList,
      TaskItem.configure({
        nested: true,
        a11y: {
          checkboxLabel: (node, checked) =>
            `${node.textContent || "할 일"} ${checked ? "완료 취소" : "완료"}`,
        },
      }),
      TableKit.configure({
        table: { resizable: false, allowTableNodeSelection: true },
      }),
      Highlight.extend({
        renderHTML({ HTMLAttributes }) {
          const color = highlightColors.includes(HTMLAttributes["data-color"])
            ? HTMLAttributes["data-color"]
            : highlightColors[0];
          return [
            "mark",
            {
              "data-color": color,
              style: `background-color:color-mix(in srgb, ${color} 35%, transparent);color:inherit`,
            },
            0,
          ];
        },
      }).configure({ multicolor: true }),
      Extension.create({
        name: "validatedNotesContent",
        addProseMirrorPlugins() {
          return [
            new Plugin({
              filterTransaction(transaction) {
                if (!transaction.docChanged) return true;
                const json = transaction.doc.toJSON();
                if (isRichDocument(json)) {
                  validated.current.set(transaction.doc,json);
                  return true;
                }
                queueMicrotask(() =>
                  latest.current.notice(
                    "지원하지 않는 서식이나 너무 큰 내용입니다. 일반 텍스트로 붙여넣어 주세요.",
                  ),
                );
                return false;
              },
            }),
          ];
        },
      }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
    ],
    editable: !readOnly,
    content: noteDocument(note),
    shouldRerenderOnTransaction: false,
    editorProps: {
      handleDOMEvents: {
        drop(view, event) {
          const drag = tableDrag.current;
          if (!drag) return false;
          tableDrag.current = null;
          const cell = (event.target as HTMLElement).closest(
            "td,th",
          ) as HTMLTableCellElement | null;
          if (!cell || view.state.doc !== drag.doc) return false;
          let pos: number;
          try {
            pos = view.posAtDOM(cell, 0);
          } catch {
            return false;
          }
          const resolved = view.state.doc.resolve(pos);
          let same = false;
          for (let d = resolved.depth; d > 0; d--)
            if (resolved.node(d).type.name === "table") {
              same = resolved.before(d) === drag.pos;
              break;
            }
          if (!same) return false;
          event.preventDefault();
          const to =
            drag.kind === "row"
              ? (cell.parentElement as HTMLTableRowElement).rowIndex
              : cell.cellIndex;
          return (drag.kind === "row" ? moveTableRow : moveTableColumn)({
            from: drag.from,
            to,
            pos: drag.pos + 1,
          })(view.state, view.dispatch);
        },
      },
      attributes: {
        spellcheck: String(spellcheck),
        autocorrect: "off",
        role: "textbox",
        "aria-label": "메모 본문",
        "aria-multiline": "true",
        class: "notes-rich-body",
        "data-placeholder": "메모를 작성하세요.",
      },
      handleKeyDown(view, event) {
        if (event.isComposing || view.composing) return false;
        if (
          event.key === "Enter" &&
          !event.shiftKey &&
          view.state.selection.empty
        ) {
          const { $from } = view.state.selection;
          for (let d = $from.depth; d > 1; d--) {
            if (!["tableCell", "tableHeader"].includes($from.node(d).type.name))
              continue;
            const row = $from.node(d - 1),
              table = $from.node(d - 2);
            if (
              $from.parent.type.name === "paragraph" &&
              $from.parentOffset === $from.parent.content.size &&
              $from.index(d - 1) === row.childCount - 1 &&
              $from.index(d - 2) === table.childCount - 1
            ) {
              event.preventDefault();
              addRowAfter(view.state, view.dispatch);
              goToNextCell(1)(view.state, view.dispatch);
              return true;
            }
            break;
          }
        }

        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "k"
        ) {
          event.preventDefault();
          latest.current.onLink();
          return true;
        }
        return false;
      },
      handleClick(_view, _pos, event) {
        const anchor = (event.target as HTMLElement).closest("a");
        if (anchor?.hasAttribute("data-note-id")) {
          event.preventDefault();
          window.dispatchEvent(
            new CustomEvent("archive:open-note", {
              detail: {
                noteId: anchor.getAttribute("data-note-id"),
                headingId: anchor.getAttribute("data-heading-id"),
              },
            }),
          );
          return true;
        }
        if (!anchor) return false;
        event.preventDefault();
        const url = safeNoteLink(anchor.getAttribute("href") ?? "");
        if (url && (event.ctrlKey || event.metaKey))
          void openExternal(url).catch(() =>
            latest.current.notice("링크를 열지 못했습니다."),
          );
        return true;
      },
    },
    onUpdate({ editor }) {
      const cached = validated.current.get(editor.state.doc);
      const doc = cached ?? editor.getJSON() as RichNode;
      if (!cached && !isRichDocument(doc)) {
        latest.current.notice(
          "이 서식은 저장할 수 없습니다. 실행 취소 후 다시 편집하세요.",
        );
        return;
      }
      const patch = { body: richText(doc), bodyDocument: doc };
      latest.current.onChange(patch, base.current);
      base.current = patch;
    },
  });
  useEffect(()=>{if(editor&&!editor.isDestroyed)editor.view.dom.spellcheck=spellcheck;},[editor,spellcheck]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    latest.current.onReady(editor);
    return () => latest.current.onReady(null);
  }, [editor]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const apply = () => {
      if (editor.isDestroyed || editor.view.composing) return;
      const current = latest.current.note;
      if (current.bodyDocument && current.bodyDocument === validated.current.get(editor.state.doc)) return;
      const content = noteDocument(current);
      // SQLite/Firestore may reorder JSON object keys. Compare the document,
      // not its serialization, so autosave acknowledgements preserve Undo/IME.
      if (!editor.schema.nodeFromJSON(content).eq(editor.state.doc)) {
        const anchor = editor.state.selection.anchor;
        editor.commands.setContent(content, { emitUpdate: false });
        // Do not let Undo restore another window's superseded document.
        const doc = editor.state.doc;
        editor.view.updateState(
          EditorState.create({
            schema: editor.schema,
            doc,
            plugins: editor.state.plugins,
            selection: TextSelection.near(
              doc.resolve(Math.min(anchor, doc.content.size)),
            ),
          }),
        );
      }
      base.current = { body: current.body, bodyDocument: current.bodyDocument };
    };
    apply();
    const compositionEnd = () => {
      queueMicrotask(apply);
    };
    // EditorContent can release its view before passive effect cleanup.
    const dom = editor.view.dom;
    dom.addEventListener("compositionend", compositionEnd);
    return () => dom.removeEventListener("compositionend", compositionEnd);
  }, [editor, note.body, note.bodyDocument]);
  useEffect(() => {
    if (!editor || editor.isDestroyed || readOnly) return;
    const measure = () => {
      if (!editor.isActive("table")) {
        setCell(null);
        return;
      }
      const { from } = editor.state.selection;
      const dom = editor.view.domAtPos(from).node;
      const element =
        dom.nodeType === Node.ELEMENT_NODE
          ? (dom as HTMLElement)
          : dom.parentElement;
      const td = element?.closest("td,th") as HTMLTableCellElement | null;
      const table = td?.closest("table");
      if (!td || !table) {
        setCell(null);
        return;
      }
      const r = td.getBoundingClientRect(),
        tr = table.getBoundingClientRect();
      const pane = editor.view.dom
        .closest(".editor-pane")!
        .getBoundingClientRect();
      if (
        r.top < pane.top + 64 ||
        r.bottom > pane.bottom ||
        r.left < pane.left ||
        r.right > pane.right
      ) {
        setCell(null);
        return;
      }
      const controlSize =
        Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(
            "--ui-control-compact",
          ),
        ) || kitMetrics.toolbar.buttonHeight;
      setCell({
        left: Math.max(pane.left + 2, tr.left - controlSize),
        top: Math.max(pane.top + 54, tr.top - controlSize),
        column: r.left + r.width / 2 - controlSize / 2,
        row: r.top + r.height / 2 - controlSize / 2,
      });
    };
    editor.on("transaction", measure);
    editor.on("focus", measure);
    window.addEventListener("resize", measure);
    document.addEventListener("scroll", measure, true);
    return () => {
      editor.off("transaction", measure);
      editor.off("focus", measure);
      window.removeEventListener("resize", measure);
      document.removeEventListener("scroll", measure, true);
    };
  }, [editor]);
  const startTableDrag = (
    kind: "row" | "column",
    e: React.DragEvent<HTMLButtonElement>,
  ) => {
    if (!editor || editor.isDestroyed) return;
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d > 1; d--) {
      if (!["tableCell", "tableHeader"].includes($from.node(d).type.name))
        continue;
      tableDrag.current = {
        kind,
        from: $from.index(kind === "row" ? d - 2 : d - 1),
        doc: editor.state.doc,
        pos: $from.before(d - 2),
      };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(
        "text/plain",
        kind === "row" ? "행 이동" : "열 이동",
      );
      break;
    }
  };
  const selectCells = (kind: "row" | "column") => {
    if (!editor || editor.isDestroyed) return;
    const { $from } = editor.state.selection;
    for (let depth = $from.depth; depth > 0; depth--) {
      if (!["tableCell", "tableHeader"].includes($from.node(depth).type.name))
        continue;
      const cell = editor.state.doc.resolve($from.before(depth));
      editor.view.dispatch(
        editor.state.tr.setSelection(
          kind === "row"
            ? CellSelection.rowSelection(cell)
            : CellSelection.colSelection(cell),
        ),
      );
      break;
    }
  };
  return (
    <>
      <EditorContent editor={editor} className="notes-rich-surface" />
      {editor && <BlockTools key={note.id} editor={editor} noteId={note.id} notice={notice} readOnly={readOnly} />}
      {cell && (
        <div className="notes-table-handles">
          <button
            draggable={!readOnly}
            onDragStart={(e) => startTableDrag("column", e)}
            onDragEnd={() => {
              tableDrag.current = null;
            }}
            aria-label="표 열 메뉴"
            title="열 추가 또는 삭제"
            style={{ left: cell.column, top: cell.top }}
            onClick={(e) => {
              selectCells("column");
              latest.current.onTableMenu("column", e.clientX, e.clientY + 8);
            }}
            data-icon-button=""
          >
            <Icon name="ellipsis" />
          </button>
          <button
            draggable={!readOnly}
            onDragStart={(e) => startTableDrag("row", e)}
            onDragEnd={() => {
              tableDrag.current = null;
            }}
            aria-label="표 행 메뉴"
            title="행 추가 또는 삭제"
            style={{ left: cell.left, top: cell.row }}
            onClick={(e) => {
              selectCells("row");
              latest.current.onTableMenu("row", e.clientX, e.clientY + 8);
            }}
            data-icon-button=""
          >
            <Icon name="ellipsis" />
          </button>
        </div>
      )}
    </>
  );
}
