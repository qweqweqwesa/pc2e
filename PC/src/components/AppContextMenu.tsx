import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Menu, type MenuItem } from "./Controls";

function editableTarget(target: HTMLElement) {
  const input = target.closest("textarea,input");
  if (input instanceof HTMLTextAreaElement && !input.disabled) return input;
  if (input instanceof HTMLInputElement && !input.disabled &&
      ["text", "search", "url", "tel", "email", "password"].includes(input.type)) return input;
  const editor = target.closest<HTMLElement>("[contenteditable]");
  return editor?.isContentEditable ? editor : null;
}

type Context = { x: number; y: number; host: HTMLElement; items: MenuItem[]; restore: () => void };
type Options = {
  scope: string;
  onSettings?: () => void;
  onError?: (message: string) => void;
};

export function AppContextMenu(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [menu, setMenu] = useState<Context>();
  useEffect(() => { setMenu(undefined); }, [options.scope]);

  useEffect(() => {
    function open(event: MouseEvent | KeyboardEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element) ||
          event.target.closest(".context-menu")) return;
      const target = event.target instanceof HTMLElement ? event.target : event.target.closest<HTMLElement>("button, [role], body");
      if (!target) return;
      const editor = editableTarget(target);
      // Keep the WebView spelling menu available on Shift+right-click in text fields.
      if (editor && event instanceof MouseEvent && event.shiftKey) return;
      const field = editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement ? editor : null;
      const selection = document.getSelection();
      const candidate = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
      const range = candidate && (!editor || editor.contains(candidate.commonAncestorContainer))
        ? candidate.cloneRange() : undefined;
      const start = field?.selectionStart, end = field?.selectionEnd;
      const canCopy = !(field instanceof HTMLInputElement && field.type === "password");
      const value = field ? field.value.slice(start ?? 0, end ?? 0) : range?.toString() || "";
      const restore = () => {
        if (editor?.isConnected) {
          editor.focus({ preventScroll: true });
          if (field && start != null && end != null) field.setSelectionRange(start, end);
        } else if (target.tabIndex >= 0 && target.isConnected) target.focus({ preventScroll: true });
        if (!field && range?.commonAncestorContainer.isConnected && selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      };
      const report = (message: string) => {
        if (latest.current.onError) latest.current.onError(message);
        else window.alert(message);
      };
      const copy: MenuItem = {
        label: "복사", shortcut: "Ctrl+C", action: () => {
          if (document.execCommand("copy")) return;
          if (!navigator.clipboard) { report("클립보드에 복사할 수 없습니다."); return; }
          void navigator.clipboard.writeText(value).catch(() => report("클립보드에 복사할 수 없습니다."));
        },
      };
      const items: MenuItem[] = [];
      const dialog = target.closest<HTMLDialogElement>("dialog[open]");
      if (editor) {
        const writable = !field?.readOnly;
        if (writable) items.push({ label: "실행 취소", shortcut: "Ctrl+Z", action: () => { document.execCommand("undo"); } });
        if (value && canCopy) {
          if (writable) items.push({ label: "잘라내기", shortcut: "Ctrl+X", action: () => {
            if (!document.execCommand("cut")) report("선택한 내용을 잘라낼 수 없습니다. Ctrl+X를 사용해 주세요.");
          } });
          items.push(copy);
        }
        if (writable) items.push({ label: "붙여넣기", shortcut: "Ctrl+V", action: () => {
          if (document.execCommand("paste")) return;
          if (!navigator.clipboard) { report("Ctrl+V로 붙여넣어 주세요."); return; }
          void navigator.clipboard.readText().then(text => {
            if (!editor.isConnected || document.activeElement !== editor) return;
            if (field && (field.selectionStart !== start || field.selectionEnd !== end)) return;
            if (range && !field) {
              const current = document.getSelection();
              if (!current?.rangeCount || current.getRangeAt(0).compareBoundaryPoints(Range.START_TO_START, range) ||
                  current.getRangeAt(0).compareBoundaryPoints(Range.END_TO_END, range)) return;
            }
            if (!document.execCommand("insertText", false, text)) report("Ctrl+V로 붙여넣어 주세요.");
          }).catch(() => report("Ctrl+V로 붙여넣어 주세요."));
        } });
        items.push({ label: "전체 선택", shortcut: "Ctrl+A", action: () => {
          if (field) field.select();
          else document.getSelection()?.selectAllChildren(editor);
        } });
      } else {
        if (value) items.push(copy);
        if (dialog) items.push({ label: "대화상자 닫기", action: () => {
          dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
        } });
        else {
          const { onSettings } = latest.current;
          if (onSettings) items.push({ label: "설정 열기", action: onSettings });
          if (!onSettings) items.push({ label: "전체 선택", action: () => {
            document.getSelection()?.selectAllChildren(target.closest("main") ?? document.body);
          } });
        }
      }
      event.preventDefault();
      const rect = target.getBoundingClientRect();
      const point = event instanceof MouseEvent && (event.clientX || event.clientY);
      setMenu({ x: point ? event.clientX : rect.left, y: point ? event.clientY : rect.bottom,
        host: dialog ?? document.body, items, restore });
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) open(event);
    };
    window.addEventListener("contextmenu", open);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("contextmenu", open);
      window.removeEventListener("keydown", key);
    };
  }, []);

  return menu?.host.isConnected ? createPortal(
    <Menu restoreFocus={false} x={menu.x} y={menu.y} items={menu.items} onClose={() => {
      setMenu(undefined);
      menu.restore();
    }} />,
    menu.host,
  ) : null;
}
