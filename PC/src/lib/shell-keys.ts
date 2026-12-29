import { useEffect, useEffectEvent } from "react";
type Commands = Record<
  "create" | "search" | "unified" | "settings" | "cancel" | "back" | "forward",
  () => void
>;
export function useShellKeys({
  detached,
  ...commands
}: Commands & { detached: boolean }) {
  const handle = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.repeat) return;
    const key = e.key.toLowerCase();
    const modifier = e.ctrlKey || e.metaKey;
    if (document.querySelector("dialog[open]")) {
      if (modifier && ["n", "f", "k", ","].includes(key)) e.preventDefault();
      return;
    }
    if (detached) return;
    let command: keyof Commands | undefined;
    if (modifier && !e.altKey) {
      if (key === "f") command = e.shiftKey ? "unified" : "search";
      if (key === "k") command = "unified";
      if (key === "," && !e.shiftKey) command = "settings";
      if (key === "n" && !e.shiftKey) command = "create";
    } else if (!modifier && e.altKey && !e.shiftKey) {
      if (
        e.target instanceof Element &&
        e.target.closest("input,textarea,select,[contenteditable]")
      )
        return;
      if (key === "arrowleft") command = "back";
      if (key === "arrowright") command = "forward";
    } else if (key === "escape") command = "cancel";
    if (command) {
      e.preventDefault();
      commands[command]();
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => handle(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
