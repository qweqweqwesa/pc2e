import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { repository } from "./repository";
import { isDesktop } from "../lib/desktop";
export type Collections = {
  collections: { id: string; name: string }[];
  folders: {
    id: string;
    libraryId: string;
    path: string;
    connected: boolean;
  }[];
  importLibraryId: string;
};
let value: Collections = {
    collections: [{ id: "main", name: "기본 보관함" }],
    folders: [],
    importLibraryId: "main",
  },
  listeners = new Set<() => void>();
let loading: Promise<void> | undefined;
export const collectionCommand = <T>(command: string, args: object = {}) =>
  invoke<T>(command, { session: repository.session().epoch, ...args });
export function refreshCollections() {
  if (!isDesktop) return Promise.resolve();
  return (loading ??= collectionCommand<Collections>("music_collections", {
    action: "list",
  })
    .then((v) => {
      if (JSON.stringify(value) !== JSON.stringify(v)) {
        value = v;
        listeners.forEach((f) => f());
      }
    })
    .finally(() => {
      loading = undefined;
    }));
}
let watchers = 0,
  timer: ReturnType<typeof setInterval> | undefined;
function updateWatch() {
  clearInterval(timer);
  timer = undefined;
  if (watchers > 0 && !document.hidden) {
    void refreshCollections().catch(() => {});
    timer = setInterval(() => void refreshCollections().catch(() => {}), 30000);
  }
}
function watch() {
  if (++watchers === 1) {
    document.addEventListener("visibilitychange", updateWatch);
    window.addEventListener("focus", updateWatch);
    updateWatch();
  }
  return () => {
    if (--watchers === 0) {
      clearInterval(timer);
      timer = undefined;
      document.removeEventListener("visibilitychange", updateWatch);
      window.removeEventListener("focus", updateWatch);
    }
  };
}
export function useMusicCollections() {
  const data = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => value,
  );
  useEffect(watch, []);
  return data;
}
