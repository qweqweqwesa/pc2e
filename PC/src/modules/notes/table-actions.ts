import type { Editor } from "@tiptap/react";
import type { MenuItem } from "../../components/Controls";
import { richText, type RichNode } from "../../lib/rich-document";
import type { TableMenu } from "./RichBody";
export function insertNotesTable(editor: Editor) {
  const { from, to, empty } = editor.state.selection;
  if (empty)
    return editor
      .chain()
      .focus()
      .insertTable({ rows: 2, cols: 2, withHeaderRow: false })
      .run();
  const lines = editor.state.doc
    .textBetween(from, to, "\n")
    .split("\n")
    .slice(0, 200);
  const columns = Math.min(
    32,
    Math.max(...lines.map((s) => s.split("\t").length)),
  );
  const table = {
    type: "table",
    content: lines.map((line) => ({
      type: "tableRow",
      content: Array.from({ length: columns }, (_, i) => ({
        type: "tableCell",
        content: [
          {
            type: "paragraph",
            content: line.split("\t")[i]
              ? [{ type: "text", text: line.split("\t")[i] }]
              : [],
          },
        ],
      })),
    })),
  };
  return editor.chain().focus().insertContentAt({ from, to }, table).run();
}
function tableToText(editor: Editor) {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name !== "table") continue;
    const text = richText(node.toJSON() as RichNode);
    return editor
      .chain()
      .focus()
      .insertContentAt(
        { from: $from.before(depth), to: $from.after(depth) },
        text.split("\n").map((line) => ({
          type: "paragraph",
          content: line ? [{ type: "text", text: line }] : [],
        })),
      )
      .run();
  }
  return false;
}
export function tableActions(editor: Editor, kind: TableMenu): MenuItem[] {
  const row: MenuItem[] = [
    {
      label: "위에 행 추가",
      action: () => {
        editor.chain().focus().addRowBefore().run();
      },
    },
    {
      label: "아래에 행 추가",
      action: () => {
        editor.chain().focus().addRowAfter().run();
      },
    },
    {
      label: "행 삭제",
      danger: true,
      action: () => {
        editor.chain().focus().deleteRow().run();
      },
    },
  ];
  const column: MenuItem[] = [
    {
      label: "앞에 열 추가",
      action: () => {
        editor.chain().focus().addColumnBefore().run();
      },
    },
    {
      label: "뒤에 열 추가",
      action: () => {
        editor.chain().focus().addColumnAfter().run();
      },
    },
    {
      label: "열 삭제",
      danger: true,
      action: () => {
        editor.chain().focus().deleteColumn().run();
      },
    },
  ];
  if (kind === "row") return row;
  if (kind === "column") return column;
  return [
    ...row,
    { ...column[0], separator: true },
    ...column.slice(1),
    {
      label: "텍스트로 변환",
      separator: true,
      action: () => {
        tableToText(editor);
      },
    },
    {
      label: "표 삭제",
      danger: true,
      action: () => {
        editor.chain().focus().deleteTable().run();
      },
    },
  ];
}
