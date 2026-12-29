import { isDesktop } from "../lib/desktop";
import {
  blobSha256,
  isNoteAttachment,
  MAX_NOTE_FILE_BYTES,
  type NoteAttachment,
} from "../lib/note-attachment";
export type { NoteAttachment } from "../lib/note-attachment";
let fetchMissing:
  ((file: NoteAttachment, owner: string) => Promise<void>) | undefined;
export function registerNoteFileDownloader(
  download: (file: NoteAttachment, owner: string) => Promise<void>,
) {
  fetchMissing = download;
  return () => {
    if (fetchMissing === download) fetchMissing = undefined;
  };
}
export function noteFileOwner(session: { uid: string | null }) {
  return session.uid === null ? "guest" : `account:${session.uid}`;
}
function fileName(value: string) {
  if (!/^[a-f0-9-]{36}\.[a-z0-9]{1,12}$/i.test(value))
    throw Error("첨부 파일 경로 오류");
  return value;
}
async function notePath(owner: string, name?: string) {
  if (!owner || owner.length > 136) throw Error("첨부 파일 계정 오류");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(owner),
  );
  const folder = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `note-media/${folder}${name ? `/${fileName(name)}` : ""}`;
}
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("archive.notes.files.v2", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function storeNoteFile(
  file: File,
  owner: string,
): Promise<NoteAttachment> {
  if (file.size > MAX_NOTE_FILE_BYTES)
    throw Error("첨부 파일은 50MB 이하여야 합니다.");
  // Own the bytes; a browser File can retain a dependency on the source path.
  const snapshot = new Blob([await file.arrayBuffer()], { type: file.type });
  const id = crypto.randomUUID(),
    extension =
      file.name
        .split(".")
        .pop()
        ?.toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, 12) || "bin";
  const attachment: NoteAttachment = {
    id,
    name: file.name,
    mime: file.type || "application/octet-stream",
    size: file.size,
    createdAt: new Date().toISOString(),
    fileName: `${id}.${extension}`,
    owner,
  };
  attachment.sha256 = await blobSha256(snapshot);
  await cacheNoteFile(
    attachment,
    snapshot,
    owner,
    new AbortController().signal,
  );
  return attachment;
}
function validateFile(value: NoteAttachment, owner: string) {
  if (!isNoteAttachment(value) || value.owner !== owner)
    throw Error("이 계정의 첨부 파일이 아닙니다.");
}
export async function readNoteFileBlob(
  value: NoteAttachment,
  owner: string,
): Promise<Blob | null> {
  validateFile(value, owner);
  if (isDesktop) {
    const { exists, readFile, BaseDirectory } =
      await import("@tauri-apps/plugin-fs");
    const path = await notePath(owner, value.fileName);
    if (!(await exists(path, { baseDir: BaseDirectory.AppData }))) return null;
    return new Blob(
      [await readFile(path, { baseDir: BaseDirectory.AppData })],
      { type: value.mime },
    );
  }
  const database = await db();
  try {
    return await new Promise((resolve, reject) => {
      const r = database
        .transaction("files")
        .objectStore("files")
        .get(`${owner}/${value.id}`);
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror = () => reject(r.error);
    });
  } finally {
    database.close();
  }
}
export async function cacheNoteFile(
  value: NoteAttachment,
  blob: Blob,
  owner: string,
  signal: AbortSignal,
): Promise<void> {
  validateFile(value, owner);
  const check = () => {
    if (signal.aborted) throw Error("첨부 파일 저장이 취소되었습니다.");
  };
  check();
  if (blob.size !== value.size || blob.size > MAX_NOTE_FILE_BYTES)
    throw Error("첨부 파일 크기가 일치하지 않습니다.");
  if (value.sha256 && (await blobSha256(blob)) !== value.sha256)
    throw Error("첨부 파일 내용이 일치하지 않습니다.");
  check();
  if (isDesktop) {
    const { open, mkdir, remove, rename, BaseDirectory } =
      await import("@tauri-apps/plugin-fs");
    const folder = await notePath(owner),
      target = await notePath(owner, value.fileName);
    const temporary = await notePath(owner, `${crypto.randomUUID()}.tmp`);
    await mkdir(folder, { baseDir: BaseDirectory.AppData, recursive: true });
    check();
    let created = false;
    try {
      const handle = await open(temporary, {
        baseDir: BaseDirectory.AppData,
        createNew: true,
        write: true,
      });
      created = true;
      try {
        const reader = blob.stream().getReader();
        try {
          for (;;) {
            check();
            const chunk = await reader.read();
            if (chunk.done) break;
            for (let offset = 0; offset < chunk.value.length;) {
              check();
              const count = await handle.write(chunk.value.subarray(offset));
              if (count <= 0) throw Error("첨부 파일 저장 실패");
              offset += count;
            }
          }
        } finally {
          reader.releaseLock();
        }
      } finally {
        await handle.close();
      }
      check();
      await rename(temporary, target, {
        oldPathBaseDir: BaseDirectory.AppData,
        newPathBaseDir: BaseDirectory.AppData,
      });
      created = false;
    } finally {
      if (created)
        await remove(temporary, { baseDir: BaseDirectory.AppData }).catch(
          () => {},
        );
    }
  } else {
    const database = await db();
    try {
      check();
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction("files", "readwrite");
        const cancel = () => tx.abort();
        signal.addEventListener("abort", cancel, { once: true });
        tx.objectStore("files").put(
          blob.slice(0, blob.size, value.mime),
          `${owner}/${value.id}`,
        );
        tx.oncomplete = () => {
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        tx.onabort = tx.onerror = () => {
          signal.removeEventListener("abort", cancel);
          reject(tx.error ?? Error("첨부 파일 저장이 취소되었습니다."));
        };
      });
    } finally {
      database.close();
    }
  }
}
async function ensureFile(value: NoteAttachment, owner: string) {
  validateFile(value, owner);
  let available: boolean;
  if (isDesktop) {
    const { exists, BaseDirectory } = await import("@tauri-apps/plugin-fs");
    available = await exists(await notePath(owner, value.fileName), {
      baseDir: BaseDirectory.AppData,
    });
  } else available = !!(await readNoteFileBlob(value, owner));
  if (!available) {
    if (!fetchMissing)
      throw Error(
        "이 기기에 첨부 파일이 없습니다. 기본 창에서 동기화를 시작하세요.",
      );
    await fetchMissing(value, owner);
  }
}
export async function duplicateNoteFile(value: NoteAttachment, owner: string) {
  await ensureFile(value, owner);
  const blob = await readNoteFileBlob(value, owner);
  if (!blob || blob.size !== value.size ||
      (value.sha256 && await blobSha256(blob) !== value.sha256))
    throw Error("첨부 원본이 누락되었거나 손상되었습니다.");
  return storeNoteFile(new File([blob], value.name, { type: value.mime }), owner);
}
export async function noteFileSource(value: NoteAttachment, owner: string) {
  await ensureFile(value, owner);
  if (isDesktop) {
    const { appDataDir, join } = await import("@tauri-apps/api/path");
    const { convertFileSrc } = await import("@tauri-apps/api/core");
    return {
      url: convertFileSrc(
        await join(await appDataDir(), await notePath(owner, value.fileName)),
      ),
      release: () => {},
    };
  }
  const blob = await readNoteFileBlob(value, owner);
  if (!blob) throw Error("첨부 파일을 읽지 못했습니다.");
  const url = URL.createObjectURL(blob);
  return { url, release: () => URL.revokeObjectURL(url) };
}
export async function openNoteFile(value: NoteAttachment, owner: string) {
  await ensureFile(value, owner);
  if (isDesktop) {
    const { openPath } = await import("@tauri-apps/plugin-opener");
    const { appDataDir, join } = await import("@tauri-apps/api/path");
    await openPath(
      await join(await appDataDir(), await notePath(owner, value.fileName)),
    );
  } else {
    const source = await noteFileSource(value, owner);
    const a = document.createElement("a");
    a.href = source.url;
    a.download = value.name;
    a.click();
    setTimeout(source.release, 1000);
  }
}
// Only discard a newly copied file whose metadata was never enqueued.
// Ordinary attachment removal retains the bytes for other windows/backups.
export async function discardNoteFile(value: NoteAttachment, owner: string) {
  if (value.owner !== owner) throw Error("계정 변경됨");
  if (isDesktop) {
    const { remove, BaseDirectory } = await import("@tauri-apps/plugin-fs");
    await remove(await notePath(owner, value.fileName), {
      baseDir: BaseDirectory.AppData,
    });
  } else {
    const database = await db();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction("files", "readwrite");
        tx.objectStore("files").delete(`${owner}/${value.id}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      database.close();
    }
  }
}
