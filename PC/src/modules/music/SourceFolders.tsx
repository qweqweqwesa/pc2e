import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { repository } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import { SourceFile, type SourceCandidate } from "../../lib/native-source-file";
import type { MusicState } from "../Music";
export function SourceFolders({ music }: { music: MusicState }) {
  const [sources, setSources] = useState<{ id: string; path: string }[]>([]),
    [selected, setSelected] = useState(""),
    [files, setFiles] = useState<SourceCandidate[]>([]),
    [already, setAlready] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function run(action: string, sourceId?: string) {
    setBusy(true);
    setError("");
    setFiles([]);
    try {
      const r = await invoke<{
        sources: typeof sources;
        files?: SourceCandidate[];
        alreadyImported?: number;
      } | null>("music_sources", {
        session: repository.session().epoch,
        action,
        sourceId,
      });
      if (r) {
        setSources(r.sources);
        setFiles(r.files ?? []);
        setAlready(r.alreadyImported ?? 0);
        if (sourceId) setSelected(sourceId);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (isDesktop) void run("list");
  }, []);
  return (
    <fieldset>
      <legend>원본 폴더·재스캔</legend>
      <p>
        등록한 폴더에서 새 파일과 변경 파일을 찾아 보관함에 복사합니다. 원본은
        이동하거나 수정하지 않습니다. 경로·크기·수정 시각이 같은 파일은
        건너뜁니다.
      </p>
      <button
        className="secondary"
        disabled={!isDesktop || busy || music.importing || music.libraryBusy}
        onClick={() => void run("choose")}
      >
        원본 폴더 등록…
      </button>
      {sources.map((s) => (
        <div key={s.id}>
          <p>{s.path}</p>
          <div className="form-row">
            <button
              className="secondary"
              disabled={busy || music.importing || music.libraryBusy}
              onClick={() => void run("scan", s.id)}
            >
              다시 스캔
            </button>
            <button
              className="secondary"
              disabled={busy || music.importing || music.libraryBusy}
              onClick={() => void run("remove", s.id)}
            >
              등록 해제
            </button>
          </div>
        </div>
      ))}
      <p>
        새 파일/변경 파일 {files.length}개 · 이미 가져온 파일 {already}개
      </p>
      {!!files.length && (
        <button
          className="primary"
          disabled={busy || music.importing || music.libraryBusy}
          onClick={() => {
            const epoch = repository.session().epoch;
            void music
              .importFiles(files.map((f) => new SourceFile(f, epoch)))
              .then(() => run("scan", selected));
          }}
        >
          {music.importing ? "가져오는 중…" : "새 파일 모두 가져오기"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
