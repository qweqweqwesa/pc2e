import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type MouseEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Icon, type IconName } from "./Icon";
import { isDesktop, windowAction } from "../lib/desktop";
export function IconButton({
  icon,
  label,
  onClick,
  disabled = false,
  active = false,
  className = "",
  expanded,
  controls,
}: {
  icon: IconName;
  label: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  active?: boolean;
  className?: string;
  expanded?: boolean;
  controls?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "active" : ""} ${className}`}
      aria-label={label}
      aria-expanded={expanded}
      aria-controls={controls}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon name={icon} />
    </button>
  );
}
export function TrafficLights({
  onNotice,
}: {
  onNotice: (message: string) => void;
}) {
  const action = (a: "close" | "minimize" | "maximize") => {
    if (!isDesktop && !(a === "close" && window.opener)) {
      onNotice("창 제어는 PC 앱에서 사용할 수 있습니다.");
      return;
    }
    void windowAction(a).catch(() => onNotice("창을 제어하지 못했습니다."));
  };
  return (
    <div className="window-actions">
      <button
        className="window-action close"
        aria-label="창 닫기"
        onClick={() => action("close")}
      >
        <span>×</span>
      </button>
      <button
        className="window-action minimize"
        aria-label="창 최소화"
        onClick={() => action("minimize")}
      >
        <span>−</span>
      </button>
      <button
        className="window-action maximize"
        aria-label="창 최대화"
        onClick={() => action("maximize")}
      >
        <span>□</span>
      </button>
    </div>
  );
}
export interface MenuItem {
  label: string;
  icon?: IconName;
  action: () => void;
  danger?: boolean;
  separator?: boolean;
  shortcut?: string;
}
export function itemMenuPosition(event: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) {
  if ("key" in event && event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
    return;
  event.preventDefault();
  event.stopPropagation();
  const rect = event.target instanceof HTMLElement
    ? event.target.getBoundingClientRect()
    : event.currentTarget.getBoundingClientRect();
  return "key" in event || (!event.clientX && !event.clientY)
    ? { x: rect.left, y: rect.bottom }
    : { x: event.clientX, y: event.clientY };
}
export function Menu({
  x,
  y,
  items,
  onClose,
  restoreFocus = true,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
  restoreFocus?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const close = () => closeRef.current();
    const el = ref.current!;
    const previous = document.activeElement;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
    el.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) close();
    };
    let prefix="",lastKey=0;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key.length===1 && e.key.trim() && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const now=performance.now();
        prefix=(now-lastKey<650?prefix:"")+e.key.toLocaleLowerCase();
        lastKey=now;
        const target=Array.from(el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"))
          .find(button=>button.textContent?.trim().toLocaleLowerCase().startsWith(prefix));
        if(target){e.preventDefault();e.stopPropagation();target.focus();}
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === "Tab") {
        close();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      const buttons = [...el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      if (!buttons.length) return;
      e.preventDefault();
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const last = buttons.length - 1;
      const next = e.key === "Home" ? 0
        : e.key === "End" ? last
        : e.key === "ArrowDown" ? (current + 1) % buttons.length
        : current <= 0 ? last : current - 1;
      buttons[next].focus();
    };
    document.addEventListener("pointerdown", outside);
    el.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    return () => {
      if (restoreFocus && previous instanceof HTMLElement) {
        queueMicrotask(() => {
          if (previous.isConnected && document.activeElement === document.body)
            previous.focus({ preventScroll: true });
        });
      }
      document.removeEventListener("pointerdown", outside);
      el.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
    };
  }, [x, y, restoreFocus]);
  return (
    <div
      ref={ref}
      className="context-menu glass"
      role="menu"
      style={{ left: x, top: y }}
    >
      {items.map((item, i) => (
        <div key={i}>
          {item.separator && <div className="menu-divider" />}
          <button
            role="menuitem"
            className={item.danger ? "danger" : ""}
            onClick={() => {
              onClose();
              item.action();
            }}
          >
            {item.icon && <Icon name={item.icon} />}
            <span>{item.label}</span>
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>
        </div>
      ))}
    </div>
  );
}
export const EmbeddedModalHost = createContext<{
  register: (close: () => void) => () => void;
} | null>(null);
export function Modal({
  title,
  children,
  onClose,
  className = "",
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdropPointer = useRef(false);
  const host = useContext(EmbeddedModalHost);
  useLayoutEffect(() => host?.register(onClose), [host, onClose]);
  useEffect(() => {
    if (host) return;
    const el = ref.current!;
    const previous = document.activeElement as HTMLElement;
    el.showModal();
    return () => {
      el.close();
      previous?.focus();
    };
  }, [host]);
  if (host)
    return (
      <EmbeddedModalHost.Provider value={null}>
        <section className={`settings-pane ${className}`} aria-label={title}>
          {children}
        </section>
      </EmbeddedModalHost.Provider>
    );
  function isBackdrop(event: { target: EventTarget; clientX: number; clientY: number }) {
    const dialog = ref.current;
    if (!dialog || event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX >= rect.right ||
      event.clientY < rect.top || event.clientY >= rect.bottom;
  }

  return (
    <dialog
      ref={ref}
      className={`modal glass ${className}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        backdropPointer.current = event.isPrimary && event.button === 0 && isBackdrop(event);
      }}
      onPointerCancel={() => { backdropPointer.current = false; }}
      onClick={(event) => {
        const startedOnBackdrop = backdropPointer.current;
        backdropPointer.current = false;
        if (startedOnBackdrop && isBackdrop(event)) onClose();
      }}
    >
      <div className="modal-heading">
        <h2>{title}</h2>
        <IconButton icon="xmark" label="닫기" onClick={onClose} />
      </div>
      {children}
    </dialog>
  );
}
export function Empty({
  icon,
  title,
  detail,
  children,
}: {
  icon: IconName;
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Icon name={icon} scale="empty" />
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      {children}
    </div>
  );
}
