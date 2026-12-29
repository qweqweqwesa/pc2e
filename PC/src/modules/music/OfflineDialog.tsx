import { useRef, useState } from "react";
import { Modal } from "../../components/Controls";
import { collectionCommand } from "../../core/music-collections";
import { isDesktop } from "../../lib/desktop";
import type { Track, MusicState } from "../Music";
export function OfflineDialog({
  tracks,
  music,
  onClose,
}: {
  tracks: Track[];
  music: MusicState;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(0),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    stop = useRef(false);
  const bytes = tracks.reduce(
      (n, t) => n + (t.offlineFile ? 0 : (t.size ?? 0)),
      0,
    ),
    unknown = tracks.filter((t) => !t.offlineFile && !t.size).length;
  async function run(keep: boolean) {
    setBusy(true);
    setError("");
    setDone(0);
    stop.current = false;
    if (!keep) music.pause();
    let count = 0;
    try {
      for (const t of tracks) {
        if (stop.current) break;
        const r = await collectionCommand<{ warning?: string }>(
          "music_offline_store",
          { trackId: t.id, keep },
        );
        count++;
        setDone(count);
        if (r.warning) throw Error(r.warning);
      }
      setMessage(
        `${count}곡 ${keep ? "PC 보관" : "PC 보관 해제"} 처리${stop.current ? " · 중지됨" : ""}`,
      );
    } catch (e) {
      setError(`${count}곡 처리 후 중단: ${String(e)}`);
    } finally {
      await music.reloadLibrary();
      setBusy(false);
    }
  }
  return (
    <Modal
      title="선택한 음악을 이 PC에 보관"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p>
        {tracks.length}곡 선택 · 이미 PC에 보관한 곡{" "}
        {tracks.filter((t) => t.offlineFile).length}곡
      </p>
      <p>
        예상 추가 용량: {(bytes / 1024 ** 3).toFixed(2)} GB
        {unknown ? ` + 크기를 모르는 ${unknown}곡` : ""}
      </p>
      <p>
        앱의 PC 로컬 데이터 폴더에 음악 복사본을 저장합니다. 외장하드
        원본·보관함·플레이리스트·재생 기록은 유지되며, 외장하드 없이도 재생할 수
        있습니다. 복사본은 자동으로 지우지 않습니다.
      </p>
      <div className="form-row">
        <button
          className="primary"
          disabled={busy || !isDesktop || music.importing || music.libraryBusy}
          onClick={() => void run(true)}
        >
          선택한 곡을 이 PC에 보관
        </button>
        <button
          className="secondary"
          disabled={busy || !isDesktop || !tracks.some((t) => t.offlineFile)}
          onClick={() => void run(false)}
        >
          선택한 곡의 PC 보관 해제
        </button>
        {busy && (
          <button
            className="secondary"
            onClick={() => {
              stop.current = true;
            }}
          >
            현재 곡 처리 후 중지
          </button>
        )}
      </div>
      <p className="music-help">
        PC 보관 해제는 PC 복사본만 지웁니다. 외장하드 음악을 수정한 경우 PC
        보관을 해제한 뒤 다시 보관하면 갱신할 수 있습니다.
      </p>
      {busy && (
        <p role="status">
          {done} / {tracks.length}곡 처리 중…
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
