import { useMusicProgress } from "../../lib/use-music-progress";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../../components/Controls";
import { parseLyrics, activeLyric } from "../../lib/music-lyrics";
import { musicLabel, trackTitle } from "../../lib/music-library";
import type { MusicState } from "../Music";
export function LyricsDialog({
  music,
  onClose,
}: {
  music: MusicState;
  onClose: () => void;
}) {
  const artist = musicLabel(music.current?.artist);
  return (
    <Modal title="가사" onClose={onClose} className="music-lyrics-modal">
      {music.current && (
        <div className="music-lyrics-track-heading">
          <strong>{trackTitle(music.current)}</strong>
          {artist && <div className="muted">{artist}</div>}
        </div>
      )}
      <MusicLyrics music={music} />
    </Modal>
  );
}

export function MusicLyrics({ music }: { music: MusicState }) {
  const lines = useMemo(
    () => parseLyrics(music.current?.lyrics ?? ""),
    [music.current?.lyrics],
  );
  const progress = useMusicProgress(music.progressClock);
  const active = activeLyric(lines, progress),
    list = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const timed = lines[0]?.time != null;
  const occurrence = music.queue[music.index]?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [occurrence, lines]);
  useEffect(() => {
    function align() {
      if (!follow || document.hidden || !list.current) return;
      const scroller = list.current;
      if (active === null) {
        if (timed) scroller.scrollTop = 0;
        return;
      }
      const row = scroller.querySelector<HTMLElement>(`[data-line="${active}"]`);
      if (!row) return;
      const offset = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTop += offset - (scroller.clientHeight - row.offsetHeight) / 2;
    }
    align();
    document.addEventListener("visibilitychange", align);
    return () => document.removeEventListener("visibilitychange", align);
  }, [active, follow, lines, occurrence, timed]);
  return (
    <>
      {timed && (
        <div className="music-lyrics-controls">
          <label className="music-check">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            자동 따라가기
          </label>
          {!follow && <button className="secondary" onClick={() => setFollow(true)}>현재 가사로 이동</button>}
        </div>
      )}
      <div
        ref={list}
        className="music-lyrics-lines"
        onWheel={() => setFollow(false)}
        onTouchMove={() => setFollow(false)}
        onKeyDown={(event) => {
          if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) setFollow(false);
        }}
        tabIndex={lines.length ? 0 : undefined}
        role="region"
        aria-label="노래 가사"
      >
        {!lines.length ? (
          <p className="muted">
            가사가 없습니다. 노래 정보 편집에서 가사를 입력하거나 LRC 파일을
            가져오세요.
          </p>
        ) : (
          lines.map((line) =>
            line.time === null ? (
              <p key={line.id}>{line.text || "\u00a0"}</p>
            ) : (
              <button
                key={line.id}
                data-line={line.id}
                aria-current={active === line.id ? "true" : undefined}
                onClick={() => music.seek(line.time!)}
              >
                {line.text || "♪"}
              </button>
            ),
          )
        )}
      </div>
    </>
  );
}
