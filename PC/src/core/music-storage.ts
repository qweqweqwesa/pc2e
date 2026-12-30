import { copyStream } from "../lib/copy-stream";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../lib/desktop";
import { repository } from "./repository";
import type { Track } from "../modules/Music";
export interface MusicLibrarySettings {
  version: number;
  activeRootId: string;
  roots: { id: string; path: string }[];
}
export const getMusicLibrarySettings = () =>
  invoke<MusicLibrarySettings>("music_library_settings");
export const chooseMusicLibrary = () =>
  invoke<MusicLibrarySettings | null>("music_choose_library");
export const resetMusicLibrary = () =>
  invoke<MusicLibrarySettings>("music_reset_library");
function validFileName(value: string) {
  return /^[a-f0-9-]{36}\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(value);
}
// UI artwork URLs are not stored track fields. Keep the revision of the record
// actually shown to the user; native deletion still does the atomic revision check.
const nativeTrackRevisions = new WeakMap<Track, number>();
export async function listNativeTracks(): Promise<Track[]> {
  const { convertFileSrc } = await import("@tauri-apps/api/core"),
    { appLocalDataDir, join } = await import("@tauri-apps/api/path");
  const art = await join(await appLocalDataDir(), "music-art");
  return (await repository.list<Track>("track"))
    .filter(
      ({ data: t }) =>
        !t.removedAt &&
        (!!t.externalFile ||
          (typeof t.mediaFile?.rootId === "string" &&
            typeof t.mediaFile?.relativePath === "string") ||
          (!!t.fileName && validFileName(t.fileName))),
    )
    .map((record) => {
      const t = record.data;
      const track: Track =
        t.artworkFile &&
        !t.artwork &&
        /^[a-f0-9]{64}\.(jpg|png|webp|gif|bmp|avif)$/.test(t.artworkFile)
          ? {
              ...t,
              artwork: convertFileSrc(art + "/" + t.artworkFile),
              cachedArtwork: true,
            }
          : t;
      nativeTrackRevisions.set(track, record.revision);
      return track;
    });
}
const activeNativeImports = new Set<string>();
export function cancelNativeImports() {
  for (const token of activeNativeImports)
    void invoke("music_import_abort", { token }).catch(() => {});
}
export async function saveNativeTrack(
  track: Track,
  file: File,
  cancelled: () => boolean = () => false,
) {
  const session = repository.session().epoch;
  if ((file as File & { external?: boolean }).external) {
    await invoke("music_external_import", {
      session,
      token: (file as File & { token: string }).token,
      data: (({ blob, ...data }) => data)(track),
    });
    return;
  }
  const { open } = await import("@tauri-apps/plugin-fs");
  const { blob, ...data } = track;
  const staged = await invoke<{ token: string; tempPath: string }>(
    "music_import_begin",
    {
      data,
      extension: file.name.split(".").pop()?.toLowerCase() || "",
      size: file.size,
      session,
    },
  );
  try {
    const handle = await open(staged.tempPath, { write: true });
    try {
      await copyStream(
        file.stream(),
        (bytes) => handle.write(bytes),
        cancelled,
      );
    } finally {
      await handle.close();
    }
    if (cancelled()) throw Error("음악 가져오기를 중단했습니다.");
    activeNativeImports.add(staged.token);
    await invoke("music_import_finish", { token: staged.token, session });
  } catch (error) {
    await invoke("music_import_abort", { token: staged.token }).catch(() => {});
    throw error;
  } finally {
    activeNativeImports.delete(staged.token);
  }
}
export async function trackSource(
  track: Track,
): Promise<{ url: string; release: () => void }> {
  if (!isDesktop) {
    if (!track.blob) throw Error("음악 파일이 없습니다.");
    const url = URL.createObjectURL(track.blob);
    return { url, release: () => URL.revokeObjectURL(url) };
  }
  const { convertFileSrc } = await import("@tauri-apps/api/core");
  if (track.mediaFile || track.externalFile || track.offlineFile) {
    const path = await invoke<string>("music_track_source", {
      trackId: track.id,
      session: repository.session().epoch,
    });
    return { url: convertFileSrc(path), release: () => {} };
  }
  // Existing locally stored records remain readable; no files or records are migrated.
  if (!track.fileName || !validFileName(track.fileName))
    throw Error("음악 파일 경로가 올바르지 않습니다.");
  const { appDataDir, join } = await import("@tauri-apps/api/path");
  return {
    url: convertFileSrc(
      await join(await appDataDir(), "media", track.fileName),
    ),
    release: () => {},
  };
}
export async function recordPlay(trackId: string) {
  await repository.put(
    "play_history",
    { id: crypto.randomUUID(), trackId, playedAt: new Date().toISOString() },
    0,
  );
}

export async function removeNativeTrack(track: Track, deleteFile: boolean) {
  let expectedRevision = nativeTrackRevisions.get(track);
  if (expectedRevision === undefined) {
    // Preserve the original full-payload guard for callers without a read baseline.
    const record = (await repository.list<Track>("track")).find(
      (r) => r.id === track.id,
    );
    if (!record) throw Error("곡이 제거되었습니다.");
    const { blob, cachedArtwork, ...expected } = track;
    if (cachedArtwork) delete expected.artwork;
    for (const key of new Set([
      ...Object.keys(record.data),
      ...Object.keys(expected),
    ])) {
      if (
        JSON.stringify(
          (record.data as unknown as Record<string, unknown>)[key] ?? null,
        ) !==
        JSON.stringify(
          (expected as unknown as Record<string, unknown>)[key] ?? null,
        )
      ) {
        throw Error(
          "곡 정보가 변경되었습니다. 보관함을 새로 불러온 뒤 다시 시도하세요.",
        );
      }
    }
    expectedRevision = record.revision;
  }
  await invoke("music_remove_track", {
    trackId: track.id,
    deleteFile,
    expectedRevision,
    session: repository.session().epoch,
  });
}
