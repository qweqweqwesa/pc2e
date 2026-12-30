import { useEffect, useRef, useState } from "react";
import { repository } from "../../core/repository";
import { parsePlaylistFile } from "../../lib/playlist-transfer";
import type { MusicState, Track } from "../Music";

export type PlaylistPreview = ReturnType<typeof parsePlaylistFile> & { epoch: string };

export function usePlaylistImport(
  tracks: Track[],
  savePlaylist: MusicState["savePlaylist"],
  openPlaylist: (id: string) => void,
) {
  const input = useRef<HTMLInputElement>(null);
  const readRequest = useRef(0);
  const saving = useRef(false);
  const [preview, setPreview] = useState<PlaylistPreview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => () => { readRequest.current++; }, []);

  async function read(file: File) {
    if (saving.current) return;
    const request = ++readRequest.current;
    const epoch = repository.session().epoch;
    const current = () => readRequest.current === request && repository.session().epoch === epoch;
    setError("");
    setPreview(null);
    try {
      if (file.size > 8_000_000) throw Error("목록 파일은 8MB 이하여야 합니다.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!current()) return;
      const result = parsePlaylistFile(file.name, text, tracks);
      if (!result.smart && !result.trackIds.length)
        throw Error("현재 보관함에서 연결할 수 있는 곡이 없습니다.");
      setPreview({ ...result, epoch });
    } catch (error) {
      if (current()) setError(error instanceof Error ? error.message : String(error));
    }
  }

  async function confirm(busy: boolean, setBusy: (busy: boolean) => void) {
    if (!preview || busy || saving.current) return;
    if (repository.session().epoch !== preview.epoch) {
      setPreview(null);
      setError("계정이 변경되었습니다. 목록 파일을 다시 선택하세요.");
      return;
    }
    const request = readRequest.current;
    saving.current = true;
    setBusy(true);
    try {
      const id = await savePlaylist({
        id: crypto.randomUUID(),
        name: preview.name,
        trackIds: preview.smart ? [] : preview.trackIds,
        ...(preview.smart ? { smart: preview.smart } : {}),
        updatedAt: new Date().toISOString(),
      });
      if (id && readRequest.current === request) {
        setPreview(null);
        if (repository.session().epoch === preview.epoch) openPlaylist(id);
      }
    } catch (error) {
      if (readRequest.current === request && repository.session().epoch === preview.epoch)
        setError(error instanceof Error ? error.message : String(error));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return {
    input, preview, error, read, confirm,
    close: () => { if (!saving.current) setPreview(null); },
    reportError: setError,
    clearError: () => setError(""),
  };
}
