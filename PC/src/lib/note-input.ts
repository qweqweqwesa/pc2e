import { useSyncExternalStore } from "react";
const key = "archive.notes.spellcheck";
const eventName = "archive:note-input-preference";
export function noteSpellcheck(): boolean {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
function subscribe(change: () => void) {
  const storage = (event: StorageEvent) => {if (event.key === key || event.key === null) change();};
  window.addEventListener("storage", storage);
  window.addEventListener(eventName, change);
  return () => {window.removeEventListener("storage", storage);window.removeEventListener(eventName, change);};
}
export function useNoteSpellcheck() {return useSyncExternalStore(subscribe,noteSpellcheck,()=>false);}
export function setNoteSpellcheck(enabled: boolean) {
  localStorage.setItem(key, enabled ? "1" : "0");
  window.dispatchEvent(new Event(eventName));
}
