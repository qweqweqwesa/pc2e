import { syncContract } from "./sync-contract.generated.ts";

export interface RichMark {
  type: string;
  attrs?: Record<string, unknown>;
}
export interface RichNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: RichMark[];
  content?: RichNode[];
}
export const highlightColors: string[] = [...syncContract.noteHighlightColors];
export function safeNoteLink(value: string): string | null {
  try {
    if (value.length > 8192 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return null;
    const url = new URL(value);
    if (url.hostname.endsWith(".localhost") ||
        (["localhost","127.0.0.1","[::1]"].includes(url.hostname) && url.port === "1420")) return null;
    return ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
const children: Record<string, string[]> = {
  doc: [
    "paragraph",
    "heading",
    "bulletList",
    "orderedList",
    "blockquote",
    "codeBlock",
    "horizontalRule",
    "table",
    "taskList",
    "photo",
  ],
  paragraph: ["text", "hardBreak", "noteReference"],
  heading: ["text", "hardBreak", "noteReference"],
  codeBlock: ["text"],
  taskList: ["taskItem"],
  taskItem: [
    "paragraph",
    "taskList",
    "bulletList",
    "orderedList",
    "heading",
    "blockquote",
    "codeBlock",
    "horizontalRule",
  ],
  bulletList: ["listItem"],
  orderedList: ["listItem"],
  listItem: [
    "paragraph",
    "heading",
    "bulletList",
    "orderedList",
    "blockquote",
    "codeBlock",
  ],
  blockquote: [
    "paragraph",
    "blockquote",
    "heading",
    "bulletList",
    "orderedList",
    "codeBlock",
  ],
  table: ["tableRow"],
  tableRow: ["tableCell", "tableHeader"],
  tableCell: [
    "paragraph",
    "bulletList",
    "orderedList",
    "blockquote",
    "heading",
  ],
  tableHeader: [
    "paragraph",
    "bulletList",
    "orderedList",
    "blockquote",
    "heading",
  ],
  photo: [],
  noteReference: [],
  text: [],
  hardBreak: [],
  horizontalRule: [],
};
export function isRichDocument(value: unknown): value is RichNode {
  let count = 0,
    textSize = 0;
  function check(raw: unknown, depth: number): boolean {
    if (!raw || typeof raw !== "object" || depth > 20 || ++count > 12000)
      return false;
    const n = raw as RichNode;
    if (
      !Object.hasOwn(children, n.type) ||
      Object.keys(n).some(
        (k) => !["type", "text", "attrs", "marks", "content"].includes(k),
      )
    )
      return false;
    if (n.type === "text") {
      if (typeof n.text !== "string" || !n.text.length) return false;
      textSize += n.text.length;
    } else if (n.text !== undefined) return false;
    if (textSize > syncContract.noteBodyLength) return false;
    if (
      n.marks !== undefined &&
      (!Array.isArray(n.marks) ||
        n.marks.some((m) => {
          if (
            !m ||
            ![
              "bold",
              "italic",
              "underline",
              "strike",
              "code",
              "link",
              "highlight",
            ].includes(m.type)
          )
            return true;
          if(m.attrs != null && (typeof m.attrs!=="object" || Array.isArray(m.attrs))) return true;
          if (m.type === "link")
            return (
              !m.attrs ||
              typeof m.attrs.href !== "string" ||
              !safeNoteLink(m.attrs.href)
            );
          if (m.type === "highlight")
            return (
              m.attrs?.color != null &&
              (typeof m.attrs.color !== "string" ||
                !highlightColors.includes(m.attrs.color))
            );
          return m.attrs != null && (typeof m.attrs !== "object" || Array.isArray(m.attrs) || Object.keys(m.attrs).length !== 0);
        }))
    )
      return false;
    if (n.marks?.length && !["text", "hardBreak"].includes(n.type))
      return false;
    if (n.marks && new Set(n.marks.map((m) => m.type)).size !== n.marks.length)
      return false;
    if (n.marks?.some((m) => m.type === "code") && n.marks.length > 1)
      return false;
    if (n.type === "codeBlock" && n.content?.some((c) => c.marks?.length))
      return false;
    const a = n.attrs ?? {};
    const allowed =
      n.type === "photo" ? ["attachmentId","label"] : n.type === "noteReference"
        ? ["noteId", "label", "headingId", "autoTitle"]
        : n.type === "heading"
          ? ["level", "textAlign", "id", "collapsed"]
          : n.type === "paragraph"
            ? ["textAlign"]
            : n.type === "orderedList"
              ? ["start", "type"]
              : n.type === "codeBlock"
                ? ["language"]
                : n.type === "taskItem"
                  ? ["checked"]
                  : ["tableCell", "tableHeader"].includes(n.type)
                    ? ["colspan", "rowspan", "colwidth", "align"]
                    : [];
    if (
      typeof a !== "object" ||
      Array.isArray(a) ||
      Object.keys(a).some((k) => !allowed.includes(k))
    )
      return false;
    if(n.type==="photo" && (typeof a.attachmentId!=="string" || !/^[A-Za-z0-9_-]{1,100}$/.test(a.attachmentId) || typeof a.label!=="string" || a.label.length>1024))return false;
    if (
      n.type === "noteReference" &&
      (typeof a.noteId !== "string" ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(a.noteId) ||
        typeof a.label !== "string" ||
        a.label.length > 500 ||
        (a.autoTitle != null && typeof a.autoTitle !== "boolean") ||
        (a.headingId != null &&
          (typeof a.headingId !== "string" ||
            !/^[A-Za-z0-9_-]{1,100}$/.test(a.headingId))))
    )
      return false;
    if (
      n.type === "heading" &&
      ((a.id != null &&
        (typeof a.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(a.id))) ||
        (a.collapsed != null && typeof a.collapsed !== "boolean"))
    )
      return false;
    if (n.type === "taskItem" && typeof a.checked !== "boolean") return false;
    if (
      ["taskItem", "listItem"].includes(n.type) &&
      n.content?.[0]?.type !== "paragraph"
    )
      return false;
    if (
      n.type === "codeBlock" &&
      a.language != null &&
      (typeof a.language !== "string" || a.language.length > 80)
    )
      return false;
    if (
      n.type === "orderedList" &&
      a.type != null &&
        (typeof a.type!=="string" || !["1", "a", "A", "i", "I"].includes(a.type))
    )
      return false;
    if (
      a.align != null &&
      (typeof a.align!=="string" || !["left", "center", "right", "justify"].includes(a.align))
    )
      return false;
    if (
      a.textAlign != null &&
      (typeof a.textAlign!=="string" || !["left", "center", "right", "justify"].includes(a.textAlign))
    )
      return false;
    if (n.type === "heading" && (typeof a.level!=="number" || ![1, 2, 3].includes(a.level)))
      return false;
    if (
      n.type === "orderedList" &&
      a.start != null &&
      (!Number.isInteger(a.start) ||
        Number(a.start) < 1 ||
        Number(a.start) > 1000000)
    )
      return false;
    if (["tableCell", "tableHeader"].includes(n.type)) {
      for (const key of ["rowspan", "colspan"])
        if (
          a[key] != null &&
          (!Number.isInteger(a[key]) ||
            Number(a[key]) < 1 ||
            Number(a[key]) > 32)
        )
          return false;
      if (
        a.colwidth != null &&
        (!Array.isArray(a.colwidth) ||
          a.colwidth.length > 32 ||
          a.colwidth.some((w) => !Number.isInteger(w) || w < 0 || w > 2000))
      )
        return false;
    }
    if (
      n.content !== undefined &&
      (!Array.isArray(n.content) ||
        n.content.some(
          (c) => !children[n.type].includes(c?.type) || !check(c, depth + 1),
        ))
    )
      return false;
    if (
      [
        "doc",
        "table",
        "tableCell",
        "tableHeader",
        "listItem",
        "bulletList",
        "orderedList",
        "blockquote",
        "taskList",
        "taskItem",
      ].includes(n.type) &&
      !n.content?.length
    )
      return false;
    if (
      (n.type === "table" && n.content!.length > 200) ||
      (n.type === "tableRow" && (n.content?.length ?? 0) > 32)
    )
      return false;
    if (n.type === "table" && !validTableGrid(n)) return false;
    return true;
  }
  return (value as RichNode)?.type === "doc" && check(value, 0);
}
// Match iPhone CommonTableMap: an empty row is valid only when earlier rowspans cover it.
function validTableGrid(table: RichNode): boolean {
  const rows=table.content ?? [], occupied=new Set<number>(); let columns=0;
  if (!rows.length || rows.length>200) return false;
  for (let y=0;y<rows.length;y++) {
    let x=0;
    for (const cell of rows[y].content ?? []) {
      while(x<32 && occupied.has(y*32+x)) x++;
      const width=Number(cell.attrs?.colspan ?? 1),height=Number(cell.attrs?.rowspan ?? 1);
      if(x+width>32 || y+height>rows.length) return false;
      for(let dy=0;dy<height;dy++) for(let dx=0;dx<width;dx++) {
        const key=(y+dy)*32+x+dx;
        if(occupied.has(key)) return false;
        occupied.add(key);
      }
      x+=width;columns=Math.max(columns,x);
    }
  }
  return columns>0 && rows.every((_,y)=>Array.from({length:columns},(_,x)=>occupied.has(y*32+x)).every(Boolean));
}
export function richText(node: RichNode): string {
  if(node.type==="photo")return `[사진: ${String(node.attrs?.label??"사진")}]`;
  if (node.type === "noteReference") return String(node.attrs?.label ?? "메모");
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  const content = node.content ?? [];
  return content
    .map(richText)
    .join(
      node.type === "tableRow"
        ? "\t"
        : ["paragraph", "heading", "codeBlock"].includes(node.type)
          ? ""
          : "\n",
    );
}
export function plainDocument(body: string): RichNode {
  return {
    type: "doc",
    content: body.split("\n").map((line) => ({
      type: "paragraph",
      ...(line ? { content: [{ type: "text", text: line }] } : {}),
    })),
  };
}
export function noteDocument(note: {
  body: string;
  bodyDocument?: RichNode | null;
}): RichNode {
  return isRichDocument(note.bodyDocument) &&
    richText(note.bodyDocument) === note.body
    ? note.bodyDocument
    : plainDocument(note.body);
}

export function photoReferences(document:RichNode|null|undefined):Set<string>{
  const ids=new Set<string>(),stack=document?[document]:[];
  let remaining=12000;
  while(stack.length&&remaining-->0){const node=stack.pop()!;if(node.type==="photo"&&typeof node.attrs?.attachmentId==="string")ids.add(node.attrs.attachmentId);if(Array.isArray(node.content))stack.push(...node.content);}
  return ids;
}
