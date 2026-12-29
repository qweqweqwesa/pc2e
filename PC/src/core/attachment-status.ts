import { useSyncExternalStore } from "react";
import type { NoteAttachment } from "../lib/note-attachment";
import type { AttachmentTransferState } from "./attachment-transfers";
const states = new Map<string, AttachmentTransferState>();
const listeners = new Set<() => void>();
let generation = 0;
const notify = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export function attachmentSyncChanged(expected?: number) {
  if (expected !== undefined && expected !== generation) return generation;
  generation++;
  states.clear();
  notify();
  return generation;
}
export function setAttachmentState(
  file: NoteAttachment,
  state: AttachmentTransferState,
) {
  states.set(`${file.owner}/${file.id}`, state);
  notify();
}
export function clearAttachmentState(file: NoteAttachment) {
  states.delete(`${file.owner}/${file.id}`);
  notify();
}
export function useAttachmentState(file: NoteAttachment) {
  return useSyncExternalStore(subscribe, () =>
    states.get(`${file.owner}/${file.id}`),
  );
}
export function useAttachmentSyncGeneration() {
  return useSyncExternalStore(subscribe, () => generation);
}

export function useTransferSummary() {
  return useSyncExternalStore(subscribe,()=>{
    const all=Array.from(states.values());
    return "첨부 승인 대기 "+all.filter(x=>x.phase==="waiting").length+" · 전송 중 "+all.filter(x=>x.phase==="uploading"||x.phase==="downloading").length+
      " · 완료 "+all.filter(x=>x.phase==="ready").length+" · 오류 "+all.filter(x=>x.phase==="error").length;
  });
}
