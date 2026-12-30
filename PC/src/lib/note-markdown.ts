import type { Note } from "./model";
import type { RichNode } from "./rich-document";
import { safeNoteLink } from "./rich-document.ts";

// Escape literal user text, including HTML and Markdown block delimiters.
export function markdownText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_{}\[\]()#+.!|~>-]/g, "\\$&");
}
const htmlText = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const rawText = (n: RichNode): string =>
  n.type==="photo" ? `[사진: ${String(n.attrs?.label??"사진")}]` : n.type === "noteReference"
    ? String(n.attrs?.label || "메모")
    : n.type === "hardBreak"
      ? "\n"
      : (n.text ??
        (n.content ?? [])
          .map(rawText)
          .join(n.type === "paragraph" ? "" : "\n"));
function codeSpan(text: string): string {
  const fence = "`".repeat(
    Math.max(0, ...(text.match(/`+/g) ?? []).map((s) => s.length)) + 1,
  );
  const padding = /^[` ]|[` ]$/.test(text) && !/^ +$/.test(text) ? " " : "";
  return fence + padding + text + padding + fence;
}
function inline(n: RichNode): string {
  if (n.type === "hardBreak") return "  \n";
  if (n.type === "noteReference")
    return markdownText(String(n.attrs?.label || "메모"));
  if (n.type !== "text") return (n.content ?? []).map(inline).join("");
  if (n.marks?.some((m) => m.type === "code")) return codeSpan(n.text ?? "");
  let value = markdownText(n.text ?? "");
  // Keep delimiter markers inside leading/trailing whitespace.
  for (const mark of n.marks ?? []) {
    const delimiter =
      mark.type === "bold"
        ? "**"
        : mark.type === "italic"
          ? "*"
          : mark.type === "strike"
            ? "~~"
            : "";
    if (delimiter)
      value = value.replace(/^(\s*)(.*?)(\s*)$/s, (_, a, b, c) =>
        b ? a + delimiter + b + delimiter + c : value,
      );
    else if (mark.type === "underline") value = "<u>" + value + "</u>";
    else if (mark.type === "highlight") value = "<mark>" + value + "</mark>";
    else if (mark.type === "link") {
      const href = safeNoteLink(String(mark.attrs?.href ?? ""));
      if (href)
        value =
          "[" +
          value +
          "](<" +
          href.replace(/</g, "%3C").replace(/>/g, "%3E") +
          ">)";
    }
  }
  return value;
}
function list(n: RichNode): string {
  return (n.content ?? [])
    .map((item, index) => {
      const prefix =
        n.type === "orderedList"
          ? String(Number(n.attrs?.start ?? 1) + index) + ". "
          : n.type === "taskList"
            ? "- [" + (item.attrs?.checked ? "x" : " ") + "] "
            : "- ";
      const body = (item.content ?? []).map(block).join("\n\n");
      return prefix + body.replace(/\n/g, "\n" + " ".repeat(prefix.length));
    })
    .join("\n");
}
function table(n: RichNode): string {
  const rows = n.content ?? [];
  // GFM cannot represent merged cells. Safe HTML preserves spans and all text.
  if (
    rows.some((row) =>
      row.content?.some(
        (c) =>
          Number(c.attrs?.colspan ?? 1) > 1 ||
          Number(c.attrs?.rowspan ?? 1) > 1,
      ),
    )
  ) {
    return (
      "<table>\n" +
      rows
        .map(
          (row) =>
            "  <tr>" +
            (row.content ?? [])
              .map((c) => {
                const tag = c.type === "tableHeader" ? "th" : "td";
                return (
                  "<" +
                  tag +
                  ' colspan="' +
                  Number(c.attrs?.colspan ?? 1) +
                  '" rowspan="' +
                  Number(c.attrs?.rowspan ?? 1) +
                  '">' +
                  htmlText(rawText(c)).replace(/\n/g, "<br>") +
                  "</" +
                  tag +
                  ">"
                );
              })
              .join("") +
            "</tr>",
        )
        .join("\n") +
      "\n</table>"
    );
  }
  const width = Math.max(1, ...rows.map((row) => row.content?.length ?? 0));
  const line = (cells: string[]) =>
    "| " +
    Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ") +
    " |";
  const rendered = rows.map((row) =>
    line(
      (row.content ?? []).map((c) =>
        (c.content ?? [])
          .map(block)
          .join("<br>")
          .replace(/  \n|\n/g, "<br>")
          .replace(/(?<!\\)\|/g, "\\|"),
      ),
    ),
  );
  const hasHeader = rows[0]?.content?.every((c) => c.type === "tableHeader");
  const header = hasHeader ? rendered.shift()! : line([]);
  return [header, line(Array(width).fill("---")), ...rendered].join("\n");
}
function block(n: RichNode): string {
  switch (n.type) {
    case "photo":return markdownText(`[사진: ${String(n.attrs?.label??"사진")}]`);
    case "doc":
      return (n.content ?? []).map(block).join("\n\n");
    case "paragraph":
      return inline(n);
    case "heading":
      return "#".repeat(Number(n.attrs?.level ?? 1)) + " " + inline(n);
    case "bulletList":
    case "orderedList":
    case "taskList":
      return list(n);
    case "blockquote":
      return (n.content ?? [])
        .map(block)
        .join("\n\n")
        .split("\n")
        .map((l) => "> " + l)
        .join("\n");
    case "horizontalRule":
      return "---";
    case "codeBlock": {
      const text = (n.content ?? []).map((c) => c.text ?? "").join("");
      const fence = "`".repeat(
        Math.max(2, ...(text.match(/`+/g) ?? []).map((s) => s.length)) + 1,
      );
      const language = String(n.attrs?.language ?? "").replace(
        /[^a-zA-Z0-9_+-]/g,
        "",
      );
      return (
        fence +
        language +
        "\n" +
        text +
        (text.endsWith("\n") ? "" : "\n") +
        fence
      );
    }
    case "table":
      return table(n);
    default:
      return inline(n);
  }
}
export function noteMarkdown(note: Note, document: RichNode): string {
  if (note.locked) throw new Error("잠금을 해제한 뒤 내보내세요.");
  const sections = ["# " + markdownText(note.title || "메모"), block(document)];
  if (note.tasks.length)
    sections.push(
      note.tasks
        .map(
          (t) =>
            "- [" +
            (t.done ? "x" : " ") +
            "] " +
            markdownText(t.text).replace(/\n/g, "\n      "),
        )
        .join("\n"),
    );
  if (note.extra)
    sections.push(markdownText(note.extra).replace(/\n/g, "  \n"));
  if (note.attachments?.length)
    sections.push(
      "## 첨부 파일\n\n첨부 파일의 이름만 포함됩니다. 파일은 별도로 저장하세요.\n\n" +
        note.attachments.map((f) => "- " + markdownText(f.name)).join("\n"),
    );
  return sections.filter(Boolean).join("\n\n") + "\n";
}
