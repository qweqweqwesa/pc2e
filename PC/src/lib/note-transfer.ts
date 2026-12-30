import { createNote, type Note } from "./model.ts";
import { isRichDocument, safeNoteLink, type RichNode } from "./rich-document.ts";

export function noteFromFile(name: string, text: string): Note {
  const title = name.replace(/\.(md|markdown|txt)$/i, "").trim().slice(0, 400) || "가져온 메모";
  const note = { ...createNote(title), folder: "", body: text.replace(/\r\n?/g, "\n") };
  if (!/\.(md|markdown)$/i.test(name)) return note;

  const content: RichNode[] = [];
  const textNodes = (value: string): RichNode[] => value ? [{ type: "text", text: value }] : [];
  const inline = (value: string): RichNode[] => {
    const nodes: RichNode[] = [];
    const token = /(\*\*([^*\n]{1,1000})\*\*|\*([^*\n]{1,1000})\*|\[([^\]\n]{1,500})\]\(([^)\s]{1,2000})\))/g;
    let offset = 0;
    for (const match of value.matchAll(token)) {
      nodes.push(...textNodes(value.slice(offset, match.index)));
      const link = match[5] && safeNoteLink(match[5]);
      if (match[2]) nodes.push({ type: "text", text: match[2], marks: [{ type: "bold" }] });
      else if (match[3]) nodes.push({ type: "text", text: match[3], marks: [{ type: "italic" }] });
      else if (link) nodes.push({ type: "text", text: match[4], marks: [{ type: "link", attrs: { href: link } }] });
      else nodes.push(...textNodes(match[0]));
      offset = match.index + match[0].length;
    }
    nodes.push(...textNodes(value.slice(offset)));
    return nodes;
  };
  const paragraph = (text: string): RichNode => ({ type: "paragraph", content: inline(text) });
  let code: string[] | undefined;
  let list: RichNode | undefined;
  for (const line of note.body.split("\n")) {
    if (/^```(?:[\w+-]*)$/.test(line)) {
      list = undefined;
      if (code) {
        content.push({ type: "codeBlock", content: textNodes(code.join("\n")) });
        code = undefined;
      } else code = [];
    } else if (code) code.push(line);
    else {
      const task = /^[-*+] \[([ xX])\] (.*)$/.exec(line);
      const bullet = /^[-*+] (.*)$/.exec(line);
      const ordered = /^(\d{1,6})\. (.*)$/.exec(line);
      const entry = task?.[2] ?? bullet?.[1] ?? ordered?.[2];
      if (entry !== undefined) {
        const kind = task ? "taskList" : bullet ? "bulletList" : "orderedList";
        if (!list || list.type !== kind) {
          list = { type: kind, content: [], ...(ordered ? { attrs: { start: Math.max(1, Number(ordered[1])) } } : {}) };
          content.push(list);
        }
        list.content!.push(task
          ? { type: "taskItem", attrs: { checked: task[1] !== " " }, content: [paragraph(entry)] }
          : { type: "listItem", content: [paragraph(entry)] });
      } else {
        list = undefined;
        const heading = /^(#{1,3})\s+(.+)$/.exec(line);
        content.push(heading
          ? { type: "heading", attrs: { level: heading[1].length, id: crypto.randomUUID() }, content: inline(heading[2]) }
          : paragraph(line));
      }
    }
  }
  const document = { type: "doc", content };
  return !code && isRichDocument(document) ? { ...note, bodyDocument: document } : note;
}

export function duplicateNoteDocument(
  document: Note["bodyDocument"], files: Map<string, string>, originalId: string, copyId: string,
): Note["bodyDocument"] {
  if (!document) return document;
  const headings = new Map<string, string>();
  function find(node: RichNode) {
    if (node.type === "heading" && typeof node.attrs?.id === "string")
      headings.set(node.attrs.id, crypto.randomUUID());
    node.content?.forEach(find);
  }
  function copy(node: RichNode): RichNode {
    const result = { ...node };
    if (node.attrs) result.attrs = { ...node.attrs };
    if (node.type === "heading") result.attrs = {
      ...result.attrs, id: headings.get(String(node.attrs?.id)) ?? crypto.randomUUID(),
    };
    if (node.type === "photo") {
      const attachmentId = files.get(String(node.attrs?.attachmentId));
      if (!attachmentId) throw Error("본문 사진의 원본 첨부를 찾을 수 없습니다.");
      result.attrs = { ...result.attrs, attachmentId };
    }
    if (node.type === "noteReference" && node.attrs?.noteId === originalId)
      result.attrs = { ...result.attrs, noteId: copyId,
        headingId: headings.get(String(node.attrs.headingId)) ?? null };
    if (node.content) result.content = node.content.map(copy);
    return result;
  }
  find(document);
  return copy(document);
}
