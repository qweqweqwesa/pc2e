import { useEffect, useRef } from "react";
import { Icon } from "../../components/Icon";
export type Control =
  "up" | "down" | "left" | "right" | "a" | "b" | "l" | "r" | "start" | "select";
const keys: Record<string, Control> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  KeyX: "a",
  KeyZ: "b",
  KeyA: "l",
  KeyS: "r",
  Enter: "start",
  ShiftRight: "select",
  Space: "a",
  KeyC: "l",
};
export function useArcadeInput(
  enabled: boolean,
  press: (c: Control, down: boolean) => void,
  pause: () => void,
  repeat = false,
) {
  const callbacks = useRef({ press, pause });
  callbacks.current = { press, pause };
  const held = useRef(new Map<string, { control: Control; next: number }>());
  const input = (source: string, c: Control, down: boolean) => {
    const m = held.current;
    if (down) {
      if (m.has(source)) return;
      const already = [...m.values()].some((v) => v.control === c);
      m.set(source, { control: c, next: performance.now() + 180 });
      if (!already) callbacks.current.press(c, true);
    } else {
      m.delete(source);
      if (![...m.values()].some((v) => v.control === c))
        callbacks.current.press(c, false);
    }
  };
  const clear = () => {
    const controls = new Set([...held.current.values()].map((v) => v.control));
    held.current.clear();
    controls.forEach((c) => callbacks.current.press(c, false));
  };
  useEffect(() => {
    if (!enabled) {
      clear();
      return;
    }
    let suspended = false,
      gatePad = false;
    const focus = () => {
      suspended = false;
    };
    const down = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('input,select,textarea,[contenteditable="true"]')
      )
        return;
      if (
        (e.code === "Enter" || e.code === "Space") &&
        e.target instanceof HTMLElement &&
        e.target.closest("button")
      )
        return;
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        callbacks.current.pause();
        return;
      }
      const c = keys[e.code];
      if (c && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        input("key:" + e.code, c, true);
      }
    };
    const up = (e: KeyboardEvent) => {
      const c = keys[e.code];
      if (c) {
        input("key:" + e.code, c, false);
      }
    };
    const blur = () => {
      suspended = true;
      gatePad = true;
      clear();
      callbacks.current.pause();
    };
    const visibility = () => {
      if (document.hidden) blur();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    const map: [number, Control][] = [
      [0, "a"],
      [1, "b"],
      [4, "l"],
      [5, "r"],
      [8, "select"],
      [9, "start"],
      [12, "up"],
      [13, "down"],
      [14, "left"],
      [15, "right"],
    ];
    const timer = setInterval(() => {
      if (suspended || document.hidden) return;
      const pad = navigator
        .getGamepads?.()
        .find((p) => p?.mapping === "standard");
      const active = new Set<Control>();
      if (pad) {
        for (const [i, c] of map) if (pad.buttons[i]?.pressed) active.add(c);
        if (pad.axes[0] < -0.5) active.add("left");
        if (pad.axes[0] > 0.5) active.add("right");
        if (pad.axes[1] < -0.5) active.add("up");
        if (pad.axes[1] > 0.5) active.add("down");
      }
      if (gatePad) {
        if (active.size) return;
        gatePad = false;
      }
      for (const c of new Set(map.map((x) => x[1])))
        input("pad:" + c, c, active.has(c));
      if (repeat) {
        const now = performance.now();
        const repeated = new Set<Control>();
        for (const h of held.current.values())
          if (["left", "right", "down"].includes(h.control) && now >= h.next) {
            h.next = now + 65;
            if (!repeated.has(h.control)) {
              callbacks.current.press(h.control, true);
              repeated.add(h.control);
            }
          }
      }
    }, 25);
    return () => {
      clearInterval(timer);
      clear();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [enabled, repeat]);
  return (c: Control, down: boolean) => {
    if (enabled) input("pointer:" + c, c, down);
  };
}
export function Pad({
  input,
  shoulders = false,
  disabled = false,
}: {
  input: (c: Control, d: boolean) => void;
  shoulders?: boolean;
  disabled?: boolean;
}) {
  const button = (c: Control, label: React.ReactNode) => (
    <button
      className="secondary"
      disabled={disabled}
      aria-label={c.toUpperCase()}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        input(c, true);
      }}
      onClick={(e) => {
        if (e.detail === 0) {
          input(c, true);
          input(c, false);
        }
      }}
      onPointerUp={() => input(c, false)}
      onLostPointerCapture={() => input(c, false)}
      onPointerCancel={() => input(c, false)}
      key={c}
    >
      {label}
    </button>
  );
  return (
    <div className="arcade-pad" aria-label="게임 조작">
      <div className="arcade-dpad">
        {button("up", <Icon name="up" />)}
        {button("left", <Icon name="back" />)}
        {button("down", <Icon name="down" />)}
        {button("right", <Icon name="forward" />)}
      </div>
      <div className="arcade-pad-middle">
        {button("select", "Select")}
        {button("start", "Start")}
      </div>
      <div className="arcade-pad-actions">
        {shoulders && button("l", "L")}
        {shoulders && button("r", "R")}
        {button("b", "B")}
        {button("a", "A")}
      </div>
    </div>
  );
}
