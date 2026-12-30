import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { Modal } from "../../components/Controls";
import { calculateNote } from "../../lib/note-math";
import type { Note } from "../../lib/model";
import { noteMarkdown } from "../../lib/note-markdown";
export function downloadDocument(content: string, mime: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, "-");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportNote(
  note: Note,
  editor: Editor,
  format: "text" | "html" | "markdown",
) {
  const name = note.title || "메모";
  if (format === "markdown") {
    downloadDocument(
      noteMarkdown(
        note,
        editor.getJSON() as import("../../lib/rich-document").RichNode,
      ),
      "text/markdown;charset=utf-8",
      `${name}.md`,
    );
    return;
  }
  if (format === "text")
    downloadDocument(
      [
        name,
        note.body,
        note.extra,
        ...note.tasks.map((t) => `${t.done ? "[x]" : "[ ]"} ${t.text}`),
      ]
        .filter(Boolean)
        .join("\n\n"),
      "text/plain;charset=utf-8",
      `${name}.txt`,
    );
  else {
    const escape = (v: string) =>
      v.replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c]!,
      );
    downloadDocument(
      `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${escape(name)}</title><style>body{font:16px/1.65 system-ui;max-width:900px;margin:40px auto;padding:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:8px}pre{white-space:pre-wrap}</style><h1>${escape(name)}</h1>${editor.getHTML()}${note.extra ? `<p>${escape(note.extra).replace(/\n/g, "<br>")}</p>` : ""}</html>`,
      "text/html;charset=utf-8",
      `${name}.html`,
    );
  }
}
export function NoteMath({
  editor,
  onClose,
  notice,
}: {
  editor: Editor;
  onClose: () => void;
  notice: (v: string) => void;
}) {
  const [expression, setExpression] = useState(
      editor.state.doc
        .textBetween(editor.state.selection.from, editor.state.selection.to)
        .replace(/=$/, "")
        .trim(),
    ),
    [answer, setAnswer] = useState<number | null>(null);
  return (
    <Modal title="수식 계산" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            setAnswer(calculateNote(expression));
          } catch (error) {
            notice(String(error));
          }
        }}
      >
        <input
          aria-label="계산할 수식"
          autoFocus
          maxLength={200}
          value={expression}
          onChange={(e) => {
            setExpression(e.target.value);
            setAnswer(null);
          }}
          placeholder="(12000 + 3500) / 2"
        />
        <p className="muted">
          숫자·사칙연산·거듭제곱·sqrt/sin/cos/tan/abs. 삼각함수는 라디안입니다.
        </p>
        {answer !== null && <output>{answer}</output>}
        <footer>
          <button>계산</button>
          {answer !== null && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                editor
                  .chain()
                  .focus()
                  .insertContent(`${expression} = ${answer}`)
                  .run();
                onClose();
              }}
            >
              메모에 삽입
            </button>
          )}
        </footer>
      </form>
    </Modal>
  );
}
export function FindReplace({
  editor,
  onClose,
  notice,
}: {
  editor: Editor;
  onClose: () => void;
  notice: (v: string) => void;
}) {
  const [needle, setNeedle] = useState(""),
    [replace, setReplace] = useState("");
  function matches() {
    const result: { from: number; to: number }[] = [];
    if (!needle) return result;
    editor.state.doc.descendants((n, pos) => {
      if (!n.isText) return;
      let offset = 0;
      while ((offset = n.text!.indexOf(needle, offset)) >= 0) {
        result.push({ from: pos + offset, to: pos + offset + needle.length });
        offset += needle.length;
      }
    });
    return result;
  }
  return (
    <Modal title="메모에서 찾기 및 바꾸기" onClose={onClose}>
      <input
        aria-label="찾을 내용"
        autoFocus
        value={needle}
        onChange={(e) => setNeedle(e.target.value)}
      />
      <input
        aria-label="바꿀 내용"
        value={replace}
        onChange={(e) => setReplace(e.target.value)}
      />
      <footer>
        <button
          onClick={() => {
            const list = matches(),
              next =
                list.find((m) => m.from >= editor.state.selection.to) ??
                list[0];
            if (next)
              editor
                .chain()
                .focus()
                .setTextSelection(next)
                .scrollIntoView()
                .run();
            else notice("일치하는 내용이 없습니다.");
          }}
        >
          다음 찾기
        </button>
        <button
          onClick={() => {
            if (
              editor.state.doc.textBetween(
                editor.state.selection.from,
                editor.state.selection.to,
              ) === needle
            )
              editor.chain().focus().insertContent(replace).run();
          }}
        >
          바꾸기
        </button>
        <button
          onClick={() => {
            const list = matches(),
              tr = editor.state.tr;
            for (const m of list.reverse())
              tr.insertText(replace, m.from, m.to);
            editor.view.dispatch(tr);
            notice(`${list.length}곳을 바꿨습니다.`);
          }}
        >
          모두 바꾸기
        </button>
      </footer>
    </Modal>
  );
}
