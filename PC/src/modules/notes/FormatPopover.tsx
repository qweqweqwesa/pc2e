import { useEffect, useRef } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { highlightColors } from "../../lib/rich-document";
export function FormatPopover({
  editor,
  x,
  y,
  onClose,
  fontSize,
  onFontSize,
}: {
  editor: Editor;
  x: number;
  y: number;
  onClose: () => void;
  fontSize: number;
  onFontSize: (value: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEditorState({
    editor,
    selector: ({ editor }) => ({
      marks: editor.state.storedMarks,
      selection: editor.state.selection,
      doc: editor.state.doc,
    }),
  });
  useEffect(() => {
    const el = ref.current!,
      r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
    el.querySelector<HTMLButtonElement>("button")?.focus();
    const pointer = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        editor.commands.focus();
      }
      if (["ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        const buttons = [...el.querySelectorAll<HTMLButtonElement>("button")];
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[
          (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
            buttons.length
        ]?.focus();
      }
    };
    document.addEventListener("pointerdown", pointer);
    el.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", pointer);
      el.removeEventListener("keydown", key);
    };
  }, [editor, x, y, onClose]);
  const paragraph = (
    label: string,
    action: () => void,
    active: boolean,
    className = "",
  ) => (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={active}
      className={className}
      onClick={() => {
        action();
        onClose();
      }}
    >
      {label}
      <span>{active ? "✓" : ""}</span>
    </button>
  );
  return (
    <div
      ref={ref}
      className="notes-format-popover glass"
      role="menu"
      aria-label="메모 서식"
      style={{ left: x, top: y }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="notes-paragraph-styles">
        {paragraph(
          "제목",
          () => editor.chain().focus().setHeading({ level: 1 }).run(),
          editor.isActive("heading", { level: 1 }),
          "notes-style-title",
        )}
        {paragraph(
          "머리말",
          () => editor.chain().focus().setHeading({ level: 2 }).run(),
          editor.isActive("heading", { level: 2 }),
          "notes-style-heading",
        )}
        {paragraph(
          "부머리말",
          () => editor.chain().focus().setHeading({ level: 3 }).run(),
          editor.isActive("heading", { level: 3 }),
          "notes-style-subheading",
        )}
        {paragraph(
          "본문",
          () => editor.chain().focus().setParagraph().run(),
          editor.isActive("paragraph"),
        )}
        {paragraph(
          "모노 스타일",
          () => editor.chain().focus().toggleCodeBlock().run(),
          editor.isActive("codeBlock"),
          "notes-style-mono",
        )}
      </div>
      <div className="notes-inline-styles">
        {(
          [
            ["볼드체", "B", "bold"],
            ["이탤릭체", "I", "italic"],
            ["밑줄", "U", "underline"],
            ["취소선", "S", "strike"],
          ] as const
        ).map(([label, text, mark]) => (
          <button
            type="button"
            key={mark}
            role="menuitemcheckbox"
            aria-checked={editor.isActive(mark)}
            aria-label={label}
            className={`notes-mark-${mark}`}
            onClick={() => editor.chain().focus().toggleMark(mark).run()}
          >
            {text}
          </button>
        ))}
      </div>
      <div className="notes-highlight-row" aria-label="하이라이트 색상">
        {highlightColors.map((color, i) => (
          <button
            type="button"
            key={color}
            aria-label={`${["보라", "분홍", "주황", "노랑", "파랑"][i]} 하이라이트`}
            aria-pressed={editor.isActive("highlight", { color })}
            style={{ "--highlight-swatch": color } as React.CSSProperties}
            onClick={() =>
              editor.chain().focus().toggleHighlight({ color }).run()
            }
          />
        ))}
        <button
          type="button"
          aria-label="하이라이트 제거"
          onClick={() => editor.chain().focus().unsetHighlight().run()}
        >
          ×
        </button>
      </div>
      <div className="notes-list-styles">
        {paragraph(
          "글머리 기호 목록",
          () => editor.chain().focus().toggleBulletList().run(),
          editor.isActive("bulletList"),
        )}
        {paragraph(
          "번호 매기기 목록",
          () => editor.chain().focus().toggleOrderedList().run(),
          editor.isActive("orderedList"),
        )}
        {paragraph(
          "블록 인용",
          () => editor.chain().focus().toggleBlockquote().run(),
          editor.isActive("blockquote"),
        )}
      </div>
      <div className="notes-list-styles">
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            editor.chain().focus().setHorizontalRule().run();
            onClose();
          }}
        >
          분리자 선
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            editor.chain().focus().unsetAllMarks().clearNodes().run();
            onClose();
          }}
        >
          서식 지우기
        </button>
      </div>
      <div className="notes-alignment-row">
        {(["left", "center", "right"] as const).map((alignment, i) => (
          <button
            type="button"
            key={alignment}
            aria-label={`${["왼쪽", "가운데", "오른쪽"][i]} 정렬`}
            aria-pressed={editor.isActive({ textAlign: alignment })}
            onClick={() => editor.chain().focus().setTextAlign(alignment).run()}
          >
            {["왼쪽", "가운데", "오른쪽"][i]}
          </button>
        ))}
      </div>
      <label className="notes-font-size">
        본문 크기
        <select
          aria-label="본문 기본 크기"
          onMouseDown={(e) => e.stopPropagation()}
          value={fontSize}
          onChange={(e) => onFontSize(Number(e.target.value))}
        >
          {[13, 15, 17, 20].map((n) => (
            <option key={n} value={n}>
              {n} pt
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
