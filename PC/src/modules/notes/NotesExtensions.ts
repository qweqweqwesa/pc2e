import {repository} from "../../core/repository";
import {noteFileSource,noteFileOwner} from "../../core/note-files";
import { Node, mergeAttributes } from "@tiptap/core";
import Heading from "@tiptap/extension-heading";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { subscribeDataStatus, collectionStore } from "../../core/data-store";
import { getNotes } from "../../lib/store";
export const NotesHeading = Heading.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      id: {
        default: null,
        parseHTML: (e) => e.getAttribute("data-section-id"),
        renderHTML: (a) => (a.id ? { "data-section-id": a.id } : {}),
      },
      collapsed: {
        default: false,
        parseHTML: (e) => e.getAttribute("data-collapsed") === "true",
        renderHTML: (a) => ({ "data-collapsed": String(a.collapsed) }),
      },
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("div");
      dom.className = "notes-heading-node";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.contentEditable = "false";
      toggle.className = "notes-heading-toggle";
      const contentDOM = document.createElement(`h${node.attrs.level}`);
      dom.append(toggle, contentDOM);
      let current = node;
      const refresh = () => {
        toggle.textContent = current.attrs.collapsed ? "›" : "⌄";
        toggle.setAttribute(
          "aria-label",
          current.attrs.collapsed ? "머리말 펼치기" : "머리말 접기",
        );
        toggle.setAttribute("aria-expanded", String(!current.attrs.collapsed));
        if (current.attrs.id) contentDOM.dataset.sectionId = current.attrs.id;
        const pos = getPos();
        toggle.hidden =
          typeof pos !== "number" || editor.state.doc.resolve(pos).depth !== 0;
      };
      refresh();
      toggle.onmousedown = (e) => e.preventDefault();
      toggle.onclick = () => {
        const pos = getPos();
        if (typeof pos === "number")
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...current.attrs,
              id: current.attrs.id ?? crypto.randomUUID(),
              collapsed: !current.attrs.collapsed,
            }),
          );
      };
      return {
        dom,
        contentDOM,
        update(next) {
          if (
            next.type !== current.type ||
            next.attrs.level !== current.attrs.level
          )
            return false;
          current = next;
          refresh();
          return true;
        },
        ignoreMutation(mutation) {
          return (
            mutation.type !== "selection" &&
            !contentDOM.contains(mutation.target)
          );
        },
      };
    };
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: new PluginKey("notesSections"),
        appendTransaction(transactions, _old, state) {
          if (!transactions.some((t) => t.docChanged)) return null;
          const tr = state.tr;
          const seen = new Set<string>();
          state.doc.descendants((node, pos) => {
            if (node.type.name !== "heading") return;
            const id = node.attrs.id;
            if (!id || seen.has(id)) {
              const next = crypto.randomUUID();
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                id: next,
              });
              seen.add(next);
            } else seen.add(id);
          });
          return tr.docChanged ? tr : null;
        },
        props: {
          decorations(state) {
            const hidden: Decoration[] = [];
            let foldedLevel: number | null = null;
            state.doc.forEach((node, pos) => {
              if (
                node.type.name === "heading" &&
                foldedLevel !== null &&
                node.attrs.level <= foldedLevel
              )
                foldedLevel = null;
              if (foldedLevel !== null)
                hidden.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: "notes-section-hidden",
                  }),
                );
              else if (node.type.name === "heading" && node.attrs.collapsed)
                foldedLevel = node.attrs.level;
            });
            return DecorationSet.create(state.doc, hidden);
          },
        },
      }),
    ];
  },
}).configure({ levels: [1, 2, 3] });
export const NoteReference = Node.create({
  name: "noteReference",
  inline: true,
  group: "inline",
  atom: true,
  addAttributes() {
    return {
      noteId: { default: "" },
      label: { default: "" },
      headingId: { default: null },
      autoTitle: { default: true },
    };
  },
  parseHTML() {
    return [
      {
        tag: "a[data-note-id]",
        getAttrs: (element) => ({
          noteId: element.getAttribute("data-note-id"),
          label: element.textContent,
          headingId: element.getAttribute("data-heading-id"),
        }),
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      "a",
      mergeAttributes(HTMLAttributes, {
        "data-note-id": node.attrs.noteId,
        "data-heading-id": node.attrs.headingId,
        href: `#archive-note-${node.attrs.noteId}`,
      }),
      node.attrs.label || "메모",
    ];
  },
  addNodeView() {
    return ({ node }) => {
      let current = node;
      const dom = document.createElement("a");
      dom.className = "notes-internal-link";
      const render = () => {
        const target = getNotes().find(
          (n) => n.id === current.attrs.noteId && !n.deleted,
        );
        dom.textContent =
          current.attrs.autoTitle && target
            ? target.title || "제목 없음"
            : current.attrs.label || "메모";
        dom.dataset.noteId = current.attrs.noteId;
        if (current.attrs.headingId)
          dom.dataset.headingId = current.attrs.headingId;
        dom.href = `#archive-note-${current.attrs.noteId}`;
      };
      render();
      const off = collectionStore("note").subscribe(render);
      return {
        dom,
        update(next) {
          if (next.type !== current.type) return false;
          current = next;
          render();
          return true;
        },
        destroy: off,
      };
    };
  },
});


export const NotePhoto=Node.create({
  name:"photo",group:"block",atom:true,draggable:true,selectable:true,
  addOptions(){return {noteId:""};},
  addAttributes(){return {attachmentId:{default:""},label:{default:"사진"}};},
  parseHTML(){return [{tag:"figure[data-attachment-id]",getAttrs:element=>({attachmentId:element.getAttribute("data-attachment-id"),label:element.getAttribute("data-label")??"사진"})}];},
  renderHTML({node}){return ["figure",{"data-attachment-id":node.attrs.attachmentId,"data-label":node.attrs.label},["figcaption",node.attrs.label]];},
  addNodeView(){const noteId=this.options.noteId;return ({node})=>{
    let current=node,alive=true,revision=0,release=()=>{},previous="";
    const dom=document.createElement("figure"),image=document.createElement("img"),caption=document.createElement("figcaption");
    dom.className="notes-inline-photo";dom.contentEditable="false";image.hidden=true;dom.append(image,caption);
    image.onerror=()=>{image.hidden=true;caption.textContent="사진을 표시할 수 없습니다. 첨부 파일을 확인하세요.";};
    const session=repository.session(),owner=noteFileOwner(session);
    const render=()=>{
      const note=getNotes().find(n=>n.id===noteId),file=note?.attachments?.find(a=>a.id===current.attrs.attachmentId);
      const valid=alive && repository.session().epoch===session.epoch && note && !note.deleted && !note.locked && file?.owner===owner && file.mime.startsWith("image/");
      const key=valid?JSON.stringify([file.id,file.sha256,file.fileName]):"";
      caption.textContent=valid?file.name:"사진 파일을 연결할 수 없습니다. 첨부 목록을 확인하세요.";
      image.alt=String(current.attrs.label||"사진");
      if(key===previous)return;previous=key;const token=++revision;release();release=()=>{};image.removeAttribute("src");image.hidden=true;
      if(!valid)return;
      void noteFileSource(file,owner).then(source=>{
        if(!alive || revision!==token || repository.session().epoch!==session.epoch){source.release();return;}
        release=source.release;image.src=source.url;image.hidden=false;
      }).catch(()=>{if(alive&&revision===token)caption.textContent="사진을 열지 못했습니다. 첨부 목록에서 다시 시도하세요.";});
    };
    render();const off=collectionStore("note").subscribe(render),offSession=subscribeDataStatus(render);
    return {dom,update(next){if(next.type!==current.type)return false;current=next;previous="";render();return true;},destroy(){alive=false;revision++;release();off();offSession();}};
  };},
});
