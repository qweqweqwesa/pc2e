import { isDesktop } from "../../lib/desktop";
import { listNativeTracks } from "../../core/music-storage";
import type { Track } from "../Music";
function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("archive.music.v1", 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore("tracks", { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function readTracks(): Promise<Track[]> {
  if (isDesktop) return listNativeTracks();
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("tracks");
    const r = tx.objectStore("tracks").getAll();
    r.onsuccess = () =>
      resolve((r.result as Track[]).filter((t) => !t.removedAt));
    r.onerror = () => reject(r.error);
    tx.oncomplete = () => db.close();
  });
}
export async function putTrack(track: Track) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("tracks", "readwrite");
    tx.objectStore("tracks").put(track);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
export async function patchPreviewTracks(
  changes: { track: Track; patch: import("../../lib/music-edit").TrackPatch }[],
) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("tracks", "readwrite");
    let failure: Error | undefined;
    for (const { track, patch } of changes) {
      const request = tx.objectStore("tracks").get(track.id);
      request.onsuccess = () => {
        const current = request.result as Track | undefined;
        if (!current || current.removedAt) {
          failure = Error("곡이 보관함에서 제거되었습니다.");
          tx.abort();
          return;
        }
        for (const key of Object.keys(patch) as (keyof Track)[])
          if (
            JSON.stringify(current[key] ?? null) !==
              JSON.stringify(track[key] ?? null) &&
            JSON.stringify(current[key] ?? null) !==
              JSON.stringify(patch[key as keyof typeof patch] ?? null)
          ) {
            failure = Error(
              "다른 창에서 곡 정보를 변경했습니다. 다시 확인하세요.",
            );
            tx.abort();
            return;
          }
        const next = { ...current, ...patch };
        for (const key of Object.keys(patch))
          if ((patch as Record<string, unknown>)[key] === undefined)
            delete (next as unknown as Record<string, unknown>)[key];
        tx.objectStore("tracks").put(next);
      };
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(failure ?? tx.error ?? Error("음악 정보 저장 실패"));
    };
  });
}
export async function removePreviewTrack(track: Track, deleteFile: boolean) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("tracks", "readwrite");
    const request = tx.objectStore("tracks").get(track.id);
    request.onsuccess = () => {
      const current = request.result as Track | undefined;
      if (!current || current.removedAt) {
        tx.abort();
        return;
      }
      const removed = { ...current, removedAt: new Date().toISOString() };
      if (deleteFile) delete removed.blob;
      tx.objectStore("tracks").put(removed);
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error ?? Error("음악 제거 실패"));
    };
  });
}
