import { useEffect, useMemo, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import { Menu, type MenuItem } from "../../components/Controls";
import { useRecordList } from "../../core/data-store";
import { isRichDocument, type RichNode } from "../../lib/rich-document";
import type { Note } from "../../lib/model";

const commands = [
  ["text", "본문"], ["h1", "제목 1"], ["h2", "제목 2"], ["h3", "제목 3"],
  ["todo", "체크리스트"], ["bullet", "글머리 목록"], ["number", "번호 목록"],
  ["quote", "인용"], ["code", "코드 블록"], ["toggle", "접을 수 있는 제목"],
  ["divider", "구분선"], ["table", "표"],
  ["template:meeting", "회의 템플릿"], ["template:project", "프로젝트 템플릿"], ["template:reading", "독서 템플릿"], ["template:daily", "일일 기록 템플릿"],
] as const;

const paragraph = (text = ""): RichNode => ({type: "paragraph", content: text ? [{type: "text", text}] : []});
const heading = (text: string): RichNode => ({type: "heading", attrs: {level: 2, id: crypto.randomUUID(), collapsed: false}, content: [{type: "text", text}]});
const todo = (text: string): RichNode => ({type: "taskItem", attrs: {checked: false}, content: [paragraph(text)]});
const templates: Record<string, () => RichNode[]> = {
  "회의": () => [heading("회의 주제"), paragraph("일시 · 참석자"), heading("논의 내용"), paragraph(), heading("다음 할 일"), {type: "taskList", content: [todo("담당자 · 기한 · 할 일")]}],
  "프로젝트": () => [heading("목표"), paragraph(), heading("진행할 일"), {type: "taskList", content: [todo("첫 번째 작업"), todo("두 번째 작업")]}, heading("결정 사항"), paragraph()],
  "독서": () => [heading("책 · 저자"), paragraph(), heading("핵심 내용"), paragraph(), heading("기억할 문장"), {type: "blockquote", content: [paragraph()]}, heading("생각과 질문"), paragraph()],
  "일일 기록": () => [heading("오늘의 기록"), paragraph(), heading("오늘 할 일"), {type: "taskList", content: [todo("가장 중요한 일")]}, heading("회고"), paragraph()],
};
function references(node: RichNode | null | undefined, target: string, depth = 0): boolean {
  return !!node && depth <= 20 && ((node.type === "noteReference" && node.attrs?.noteId === target) || (node.content ?? []).some(child => references(child, target, depth + 1)));
}

export function BlockTools({editor, noteId, notice, readOnly}: {editor: Editor; noteId: string; notice: (value: string) => void; readOnly: boolean}) {
  useEditorState({editor, selector: ({editor}) => ({doc: editor.state.doc, from: editor.state.selection.from, to: editor.state.selection.to})});
  const snapshot = editor.state;
  const [notes] = useRecordList<Note>("note");
  const [menu, setMenu] = useState<{x: number; y: number; items: MenuItem[]} | null>(null);
  const [dismissed, setDismissed] = useState<EditorState | null>(null);
  const [active, setActive] = useState(0);
  const slashView = useRef<HTMLDivElement>(null);
  const {selection} = snapshot;
  const { $from } = selection;
  const prefix = selection.empty && $from.depth === 1 && $from.parent.type.name === "paragraph" ? $from.parent.textBetween(0, $from.parentOffset) : "";
  const match = /^\/([\p{L}\p{N} _-]{0,40})$/u.exec(prefix);
  const query = match?.[1].toLocaleLowerCase() ?? "";
  const slash = !readOnly && match && !(dismissed && dismissed.doc === snapshot.doc && dismissed.selection.eq(selection)) && $from.parentOffset === $from.parent.content.size;
  const choices = commands.filter(([id, label]) => id.includes(query) || label.includes(query));
  const safe = (state: EditorState) => !readOnly && !editor.isDestroyed && editor.isEditable && !editor.view.composing && editor.state.doc === state.doc && editor.state.selection.eq(state.selection);
  const commit = (state: EditorState, content: RichNode[], index: number) => {
    if (!safe(state)) return;
    const document: RichNode = {type: "doc", content};
    if (!isRichDocument(document)) {notice("문서 크기나 블록 구조를 확인하세요."); return;}
    const replacement = editor.schema.nodeFromJSON(document);
    const tr = editor.state.tr.replaceWith(0, editor.state.doc.content.size, replacement.content);
    let position = 0;
    for (let i = 0; i < Math.min(index, replacement.childCount); i++) position += replacement.child(i).nodeSize;
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(position + 1, tr.doc.content.size)))).scrollIntoView();
    editor.view.dispatch(tr); editor.commands.focus();
  };
  const blockAction = (action: "duplicate" | "up" | "down" | "delete", state = editor.state) => {
    if (!safe(state)) return;
    const index = state.selection.$from.index(0), content = (state.doc.toJSON() as RichNode).content ?? [];
    if (!content[index]) return;
    if (action === "duplicate") {
      const copied = JSON.parse(JSON.stringify(content[index])) as RichNode;
      const renew = (node: RichNode) => {if (node.type === "heading") node.attrs = {...node.attrs, id: crypto.randomUUID()}; node.content?.forEach(renew);};
      renew(copied); content.splice(index + 1, 0, copied); commit(state, content, index + 1);
    } else if (action === "delete") {
      content.splice(index, 1); if (!content.length) content.push(paragraph()); commit(state, content, Math.min(index, content.length - 1));
    } else {
      const next = index + (action === "up" ? -1 : 1);
      if (next < 0 || next >= content.length) return;
      [content[index], content[next]] = [content[next], content[index]]; commit(state, content, next);
    }
  };
  const run = (id: string, state: EditorState, removeSlash = false) => {
    if (!safe(state)) return;
    let chain = editor.chain().focus();
    if (removeSlash) chain = chain.deleteRange({from: state.selection.$from.start(), to: state.selection.from});
    if (id.startsWith("template:")) {
      const label: Record<string, string> = {meeting: "회의", project: "프로젝트", reading: "독서", daily: "일일 기록"};
      const build = templates[label[id.slice(9)]];
      if (build) chain.insertContent(build()).run();
      setActive(0); setMenu(null); return;
    }
    switch (id) {
      case "text": chain.setParagraph().run(); break;
      case "h1": chain.setHeading({level: 1}).run(); break;
      case "h2": chain.setHeading({level: 2}).run(); break;
      case "h3": chain.setHeading({level: 3}).run(); break;
      case "todo": chain.toggleTaskList().run(); break;
      case "bullet": chain.toggleBulletList().run(); break;
      case "number": chain.toggleOrderedList().run(); break;
      case "quote": chain.toggleBlockquote().run(); break;
      case "code": chain.toggleCodeBlock().run(); break;
      case "toggle": chain.setHeading({level: 2}).updateAttributes("heading", {collapsed: false}).run(); break;
      case "divider": chain.setHorizontalRule().run(); break;
      case "table": chain.insertTable({rows: 2, cols: 2, withHeaderRow: false}).run(); break;
    }
    setActive(0); setMenu(null);
  };
  useEffect(() => {
    setActive(0);
  }, [query]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || editor.view.composing || readOnly || !editor.isEditable) return;
      if (slash) {
        if (event.key === "Escape") {event.preventDefault(); event.stopImmediatePropagation(); setDismissed(editor.state); return;}
        if (["ArrowDown", "ArrowUp"].includes(event.key) && choices.length) {
          event.preventDefault(); event.stopImmediatePropagation();
          setActive(value => (value + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length); return;
        }
        if (event.key === "Enter" && choices.length) {
          event.preventDefault(); event.stopImmediatePropagation(); run(choices[Math.min(active, choices.length - 1)][0], editor.state, true); return;
        }
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "d") {event.preventDefault(); event.stopImmediatePropagation(); blockAction("duplicate");}
      else if ((event.ctrlKey || event.metaKey) && event.shiftKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {event.preventDefault(); event.stopImmediatePropagation(); blockAction(event.key === "ArrowUp" ? "up" : "down");}
    };
    const dom = editor.view.dom; dom.addEventListener("keydown", onKey, true);
    return () => dom.removeEventListener("keydown", onKey, true);
  });
  useEffect(() => {
    const panel = slashView.current;
    if (!slash || !panel) return;
    const caret = editor.view.coordsAtPos(snapshot.selection.from), box = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(caret.left, innerWidth - box.width - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(caret.bottom, innerHeight - box.height - 8))}px`;
    panel.querySelector<HTMLElement>(`[data-command-index="${active}"]`)?.scrollIntoView({block: "nearest"});
  }, [slash, snapshot, active, choices.length, editor]);
  const backlinkCache = useRef(new Map<string, {document: Note["bodyDocument"]; hidden: boolean; matches: boolean}>());
  const links = useMemo(() => {
    const result: Note[] = [], live = new Set<string>();
    for (const note of notes) {
      live.add(note.id);
      const hidden = note.id === noteId || !!note.deleted || !!note.locked;
      let cached = backlinkCache.current.get(note.id);
      if (!cached || cached.document !== note.bodyDocument || cached.hidden !== hidden) {
        cached = {document: note.bodyDocument, hidden, matches: !hidden && references(note.bodyDocument, noteId)};
        backlinkCache.current.set(note.id, cached);
      }
      if (cached.matches) result.push(note);
    }
    for (const id of backlinkCache.current.keys()) if (!live.has(id)) backlinkCache.current.delete(id);
    return result;
  }, [notes, noteId]);
  const navigate = (id: string) => window.dispatchEvent(new CustomEvent("archive:open-note", {detail: {noteId: id}}));
  const headings: {label: string; position: number}[] = [];
  snapshot.doc.descendants((node, position) => {if (node.type.name === "heading") headings.push({label: node.textContent || "제목 없음", position});});
  const reveal = (position: number, state: EditorState) => {
    if (!safe(state)) return;
    const tr = state.tr;
    // Reveal only the active top-level heading section's collapsed ancestors.
    const topIndex = state.doc.resolve(position).index(0), stack: {pos: number; level: number; collapsed: boolean; attrs: Record<string, unknown>}[] = [];
    let offset = 0;
    for (let index = 0; index <= topIndex; index++) {
      const node = state.doc.child(index);
      if (node.type.name === "heading") {while (stack.length && stack[stack.length - 1].level >= Number(node.attrs.level)) stack.pop(); stack.push({pos: offset, level: Number(node.attrs.level), collapsed: !!node.attrs.collapsed, attrs: node.attrs});}
      offset += node.nodeSize;
    }
    for (const item of stack) if (item.collapsed) tr.setNodeMarkup(item.pos, undefined, {...item.attrs, collapsed: false});
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(position + 1, tr.doc.content.size)))).scrollIntoView();
    editor.view.dispatch(tr); editor.commands.focus();
  };
  useEffect(() => {
    const handler = (event: Event) => {
      const request = (event as CustomEvent<{noteId: string; kind: string; x: number; y: number}>).detail;
      if (!request || request.noteId !== noteId || editor.isDestroyed) return;
      const state = editor.state;
      let items: MenuItem[] = [];
      if (request.kind === "blocks" && !readOnly) items = [
        ...commands.map(([id, label]) => ({label, action: () => run(id, state)})),
        {label: "블록 복제", separator: true, shortcut: "Ctrl+D", action: () => blockAction("duplicate", state)},
        {label: "위로 이동", action: () => blockAction("up", state)},
        {label: "아래로 이동", action: () => blockAction("down", state)},
        {label: "블록 삭제", danger: true, action: () => blockAction("delete", state)},
      ];
      if (request.kind === "templates" && !readOnly) items = Object.entries(templates).map(([label, build]) => ({label, action: () => {
        const content = (state.doc.toJSON() as RichNode).content ?? [], index = state.selection.$from.index(0) + 1;
        content.splice(index, 0, ...build()); commit(state, content, index);
      }}));
      if (request.kind === "outline") items = headings.map(item => ({label: item.label, action: () => reveal(item.position, state)}));
      if (request.kind === "links") items = [
        ...links.slice(0, 100).map(note => ({label: `나를 연결한 메모 · ${note.title}`, action: () => navigate(note.id)})),
        ...(!readOnly ? notes.filter(note => note.id !== noteId && !note.deleted && !note.locked).slice(0, 100).map((note, index) => ({label: `연결 추가 · ${note.title}`, separator: index === 0, action: () => {
          if (safe(state)) editor.chain().focus().insertContent({type: "noteReference", attrs: {noteId: note.id, label: note.title, autoTitle: true, headingId: null}}).run();
        }})) : []),
      ];
      if (items.length) setMenu({x: request.x, y: request.y, items});
      else notice(request.kind === "outline" ? "문서에 제목이 없습니다." : "표시할 항목이 없습니다.");
    };
    window.addEventListener("archive:note-tools", handler);
    return () => window.removeEventListener("archive:note-tools", handler);
  });
  return <>
    {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    {slash && <div ref={slashView} className="context-menu glass" role="listbox" aria-label="블록 빠른 삽입" onMouseDown={event => event.preventDefault()}>
      {choices.length ? choices.map(([id, label], index) => <button key={id} role="option" aria-selected={index === Math.min(active, choices.length - 1)} data-command-index={index} onClick={() => run(id, snapshot, true)}>{label}</button>) : <span>일치하는 블록이 없습니다.</span>}
    </div>}
  </>;
}
