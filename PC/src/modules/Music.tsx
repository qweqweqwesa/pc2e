import { useMusicProgress } from "../lib/use-music-progress";
import { hasMusicDrag, readMusicDrag } from "../lib/music-drag";
import { musicLabel, timeLabel, trackTitle } from "../lib/music-library";
import { LyricsDialog, MusicLyrics } from "./music/LyricsDialog";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { IconButton, Modal } from "../components/Controls";
import { useMusic } from "./music/useMusic";
export { useMusic } from "./music/useMusic";
export interface Track {
  id: string;
  offlineFile?: { name: string; hash: string; size: number; savedAt: number };
  libraryId?: string;
  externalFile?: { folderId: string; relativePath: string };
  artworkFile?: string;
  contentHash?: string;
  cachedArtwork?: boolean;
  name: string;
  album: string;
  blob?: Blob;
  fileName?: string;
  mediaFile?: { rootId: string; relativePath: string };
  size?: number;
  artist?: string;
  favorite?: boolean;
  removedAt?: string;
  replayGain?: import("../lib/music-audio").ReplayGain;
  artwork?: string;
  duration?: number;
  albumArtist?: string;
  compilation?: boolean;
  disc?: number;
  trackNumber?: number;
  addedAt?: string;
  genre?: string;
  year?: number;
  lyrics?: string;
  comment?: string;
  composer?: string;
  importFingerprint?: string;
}
export type MusicState = ReturnType<typeof useMusic>;
function PlayerTimeline({ music }: { music: MusicState }) {
  return <TrackTimeline key={music.queue[music.index]?.id} music={music} />;
}
function TrackTimeline({ music }: { music: MusicState }) {
  const progress = useMusicProgress(music.progressClock);
  const [preview, setPreview] = useState<number>();
  const gesture = useRef<{ pointer: number; value?: number } | null>(null);
  const displayed = preview ?? progress;
  const duration = Math.max(0, Number.isFinite(music.duration) ? music.duration : 0);
  const position = Number.isFinite(displayed) ? Math.max(0, Math.min(displayed, duration)) : 0;
  function finish(pointer: number, commit: boolean) {
    const scrub = gesture.current;
    if (scrub?.pointer !== pointer) return;
    gesture.current = null;
    setPreview(undefined);
    if (commit && scrub.value !== undefined) music.seek(scrub.value);
  }
  return (
      <div className="player-timeline">
        <span className="elapsed">{timeLabel(position)}</span>
        <input
          type="range"
          className="mini-progress"
          aria-label="재생 위치"
          aria-valuetext={`${timeLabel(position)} / ${timeLabel(duration)}`}
          min={0}
          max={duration || 1}
          step="any"
          value={position}
          disabled={!music.current || duration <= 0}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            gesture.current = { pointer: event.pointerId };
            setPreview(position);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerUp={(event) => finish(event.pointerId, true)}
          onPointerCancel={(event) => finish(event.pointerId, false)}
          onLostPointerCapture={(event) => finish(event.pointerId, false)}
          onChange={(event) => {
            const value = Number(event.currentTarget.value);
            if (gesture.current) {
              gesture.current.value = value;
              setPreview(value);
            } else music.seek(value);
          }}
          onKeyDown={(event) => {
            const { key, currentTarget } = event;
            if (event.ctrlKey || event.altKey || event.metaKey ||
                !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key)) return;
            event.preventDefault();
            if (gesture.current) return;
            const rightToLeft = getComputedStyle(currentTarget).direction === "rtl";
            const forward = key === "ArrowUp" || key === (rightToLeft ? "ArrowLeft" : "ArrowRight");
            const next = key === "Home" ? 0 : key === "End" ? duration : position + (forward ? 5 : -5);
            music.seek(next);
          }}
          style={
            {
              "--range-progress": `${duration > 0 ? (position / duration) * 100 : 0}%`,
            } as React.CSSProperties
          }
        />
        <span className="remaining">
          −{timeLabel(duration - position)}
        </span>
      </div>
  );
}
function PlayerVolume({ music }: { music: MusicState }) {
  return (
    <div className="volume-controls">
      <IconButton icon={music.muted ? "muted" : "volume"} label={music.muted ? "음소거 해제" : "음소거"} onClick={music.toggleMute} />
      <input type="range" aria-label="음량" min={0} max={1} step={0.01}
        value={music.muted ? 0 : music.volume}
        onChange={(event) => music.setVolume(Number(event.target.value))}
      />
    </div>
  );
}
export function MiniPlayer({
  music,
  onOpenLibrary,
  compact = false,
  onToggleCompact,
  onHide,
}: {
  music: MusicState;
  onOpenLibrary: () => void;
  compact?: boolean;
  onToggleCompact?: () => void;
  onHide?: () => void;
}) {
  const [lyrics, setLyrics] = useState(false);
  const [nowPlaying, setNowPlaying] = useState(false);
  const [nowPlayingLimit, setNowPlayingLimit] = useState(12);
  const [nowPlayingLyrics, setNowPlayingLyrics] = useState(false);
  const [popover, setPopover] = useState<"queue" | "volume" | null>(null);
  const [showsHistory, setShowsHistory] = useState(false);
  const [queueLimit, setQueueLimit] = useState(60);
  const queueOpen = popover === "queue";
  const hasUpcoming = music.queue.length > music.index + 1;
  const queueStart = showsHistory ? 0 : music.index;
  const queueEnd = showsHistory ? music.index : music.queue.length;
  const queueCount = Math.max(0, queueEnd - queueStart);
  const shownQueue = queueOpen ? music.queue.slice(queueStart, Math.min(queueEnd, queueStart + queueLimit)) : [];
  const queueTracks = useMemo(
    () => queueOpen || (nowPlaying && !nowPlayingLyrics) ? new Map(music.tracks.map(track => [track.id, track])) : undefined,
    [queueOpen, nowPlaying, nowPlayingLyrics, music.tracks],
  );
  const ref = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const queueScrollRef = useRef<HTMLDivElement>(null);
  const queueMoreFocus = useRef<string | undefined>(undefined);
  const nowPlayingPanel = useRef<HTMLDivElement>(null);
  const nowPlayingMoreFocus = useRef<string | undefined>(undefined);
  const volumeButton = useRef<HTMLButtonElement>(null);
  const queueButton = useRef<HTMLButtonElement>(null);
  const popoverID = useId();
  function changeQueueView(history: boolean) {
    if (showsHistory === history) return;
    if (queueScrollRef.current) queueScrollRef.current.scrollTop = 0;
    setQueueLimit(60);
    setShowsHistory(history);
  }
  function closePopover(restoreFocus = false) {
    if (restoreFocus) (popover === "queue" ? queueButton : volumeButton).current?.focus();
    setPopover(null);
  }
  useLayoutEffect(() => {
    const entryID = queueMoreFocus.current;
    if (!entryID) return;
    queueMoreFocus.current = undefined;
    if (!queueOpen) return;
    const rows = queueScrollRef.current?.querySelectorAll<HTMLElement>("[data-queue-entry]");
    const target = rows && [...rows].find(row => row.dataset.queueEntry === entryID);
    target?.querySelector("button")?.focus();
  }, [queueLimit, queueOpen]);
  useLayoutEffect(() => {
    const id = nowPlayingMoreFocus.current;
    nowPlayingMoreFocus.current = undefined;
    if (!id || !nowPlaying || nowPlayingLyrics) return;
    const rows = nowPlayingPanel.current?.querySelectorAll<HTMLElement>("[data-queue-entry]");
    const row = rows && [...rows].find(item => item.dataset.queueEntry === id);
    row?.querySelector("button")?.focus();
  }, [nowPlayingLimit, nowPlaying, nowPlayingLyrics]);
  useLayoutEffect(() => {
    if (nowPlayingPanel.current) nowPlayingPanel.current.scrollTop = 0;
  }, [nowPlayingLyrics, nowPlaying]);
  useEffect(() => {
    if (!popover) return;
    popoverRef.current?.focus();
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setPopover(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
    };
  }, [popover]);
  const repeatLabel =
    music.repeat === "off"
      ? "반복 안 함"
      : music.repeat === "all"
        ? "전체 반복"
        : "한 곡 반복";
  const currentTitle = music.current ? trackTitle(music.current) : "재생 중인 음악 없음";
  const artworkAction = music.current ? "현재 노래의 앨범 보기" : "음악 보관함 열기";
  const currentDetails = music.current
    ? [...new Set([musicLabel(music.current.artist), musicLabel(music.current.album)].filter(Boolean))].join(" — ")
    : "";
  return (
    <div
      className={`mini-player ${compact ? "is-compact" : ""}`}
      ref={ref}
      role="region"
      data-tauri-drag-region=""
      aria-label="음악 플레이어"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !popover) return;
        event.stopPropagation();
        closePopover(true);
      }}
    >
      <div className="player-transport" role="group" aria-label="재생 조절">
        <button
          className="icon-button player-shuffle"
          aria-label="임의 재생"
          aria-pressed={music.shuffle}
          onClick={music.toggleShuffle}
          title="임의 재생"
        >
          <Icon name="shuffle" />
        </button>
        <IconButton
          icon="previous"
          label="이전 곡"
          onClick={() => music.step(-1)}
          disabled={!music.current}
        />
        <IconButton
          icon={music.playing ? "pause" : "play"}
          label={music.playing ? "일시 정지" : "재생"}
          onClick={music.toggle}
          disabled={!music.current && !music.tracks.length}
          className="play-button"
        />
        <IconButton
          icon="next"
          label="다음 곡"
          onClick={() => music.step(1)}
          disabled={!music.current || (!hasUpcoming && music.repeat !== "all")}
        />
        <button
          className="icon-button player-repeat"
          aria-label={repeatLabel}
          aria-pressed={music.repeat !== "off"}
          title={repeatLabel}
          onClick={music.cycleRepeat}
        >
          <Icon name={music.repeat === "one" ? "repeatOne" : "repeat"} />
        </button>
      </div>
      {!compact && <div className="classic-volume"><PlayerVolume music={music} /></div>}
      <div className="player-lcd">
        <button
          className="album-mini"
          onClick={onOpenLibrary}
          aria-label={artworkAction}
          title={artworkAction}
        >
          {music.current?.artwork ? (
            <img src={music.current.artwork} alt="" />
          ) : (
            <Icon name="music" />
          )}
        </button>
        <div className="player-information">
          {music.current ? (
            <button className="player-current-title" title={currentTitle}
              aria-label={`지금 재생 중 열기: ${currentTitle}`}
              onClick={() => {
                setPopover(null);
                setNowPlayingLimit(12);
                setNowPlayingLyrics(false);
                setNowPlaying(true);
              }}
            >{currentTitle}</button>
          ) : <strong>{currentTitle}</strong>}
          {currentDetails && <span title={currentDetails}>{currentDetails}</span>}
        </div>
      </div>
      <PlayerTimeline music={music} />
      <div className="player-output">
        <button
          className="icon-button player-volume"
          ref={volumeButton}
          aria-label="음량 조절"
          aria-expanded={popover === "volume"}
          aria-controls={popover === "volume" ? popoverID : undefined}
          title="음량 조절"
          onClick={() => setPopover(popover === "volume" ? null : "volume")}
        >
          <Icon name={music.muted ? "muted" : "volume"} />
        </button>
        <button
          className="icon-button player-queue-toggle"
          ref={queueButton}
          aria-label="재생 대기"
          aria-expanded={popover === "queue"}
          aria-controls={popover === "queue" ? popoverID : undefined}
          title="재생 대기"
          onClick={() => {
            setShowsHistory(false);
            setQueueLimit(60);
            setPopover(popover === "queue" ? null : "queue");
          }}
        >
          <Icon name="queue" />
        </button>
      </div>
      {lyrics && (
        <LyricsDialog music={music} onClose={() => setLyrics(false)} />
      )}
      {nowPlaying && (
        <Modal title="지금 재생 중" className="music-now-playing" onClose={() => setNowPlaying(false)}>
          <div className="music-now-playing-layout">
            <div className="music-now-playing-main">
              <button className="music-album-cover music-now-playing-art" aria-label={artworkAction} title={artworkAction} onClick={() => {
                setNowPlaying(false);
                onOpenLibrary();
              }}>
                {music.current?.artwork ? <img src={music.current.artwork} alt="" /> : <Icon name="music" scale="artwork" />}
              </button>
              <div className="music-now-playing-info">
                <h3>{currentTitle}</h3>
                {currentDetails && <p>{currentDetails}</p>}
              </div>
              <PlayerTimeline music={music} />
              <div className="music-now-playing-transport" role="group" aria-label="재생 조절">
                <IconButton icon="shuffle" label={music.shuffle ? "임의 재생 끄기" : "임의 재생 켜기"} active={music.shuffle} onClick={music.toggleShuffle} />
                <IconButton icon="previous" label="이전 곡" disabled={!music.current} onClick={() => music.step(-1)} />
                <IconButton icon={music.playing ? "pause" : "play"} label={music.playing ? "일시 정지" : "재생"}
                  disabled={!music.current && !music.tracks.length} onClick={music.toggle} />
                <IconButton icon="next" label="다음 곡" disabled={!music.current || (!hasUpcoming && music.repeat !== "all")} onClick={() => music.step(1)} />
                <IconButton icon={music.repeat === "one" ? "repeatOne" : "repeat"} label={repeatLabel} active={music.repeat !== "off"} onClick={music.cycleRepeat} />
              </div>
              <PlayerVolume music={music} />
            </div>
            <section className="music-now-playing-next" aria-label={nowPlayingLyrics ? "가사" : "다음에 재생"}>
              <div className="queue-view-switch" role="group" aria-label="플레이어 보기">
                <button className="secondary" aria-pressed={!nowPlayingLyrics} onClick={() => setNowPlayingLyrics(false)}>다음에 재생</button>
                <button className="secondary" aria-pressed={nowPlayingLyrics} onClick={() => setNowPlayingLyrics(true)}>가사</button>
              </div>
              <div className="music-now-playing-panel" ref={nowPlayingPanel}>
              {nowPlayingLyrics ? <MusicLyrics music={music} /> : <>
              {hasUpcoming ? (
                <ul className="queue-items">
                  {music.queue.slice(music.index + 1, music.index + 1 + nowPlayingLimit).map(entry => {
                    const track = queueTracks?.get(entry.trackId);
                    if (!track) return null;
                    const title = trackTitle(track);
                    const artist = musicLabel(track.artist);
                    return (
                      <li key={entry.id} className="queue-entry" data-queue-entry={entry.id}>
                        <button onClick={() => music.activateQueueEntry(entry.id)}>
                          <span className="queue-artwork" aria-hidden="true">
                            {track.artwork ? <img src={track.artwork} alt="" loading="lazy" /> : <Icon name="music" />}
                          </span>
                          <span className="queue-track-text">
                            <strong title={title}>{title}</strong>
                            {artist && <small title={artist}>{artist}</small>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="queue-empty">다음에 재생할 곡이 없습니다.</p>}
              {music.queue.length - music.index - 1 > nowPlayingLimit && (
                <button className="secondary" onClick={() => {
                  nowPlayingMoreFocus.current = music.queue[music.index + 1 + nowPlayingLimit]?.id;
                  setNowPlayingLimit(limit => limit + 12);
                }}>더 보기</button>
              )}
              </>}
              </div>
            </section>
          </div>
        </Modal>
      )}
      <div className="player-layout-controls">
        <IconButton
          icon="note"
          label="가사"
          disabled={!music.current}
          onClick={() => {
            setPopover(null);
            setLyrics(true);
          }}
        />

        {onToggleCompact && (
          <IconButton
            icon={compact ? "down" : "up"}
            label={compact ? "플레이어 펼치기" : "플레이어 줄이기"}
            onClick={() => {
              setPopover(null);
              onToggleCompact();
            }}
          />
        )}
        {onHide && (
          <IconButton
            icon="xmark"
            label="음악 플레이어 닫기 · 재생 유지"
            onClick={onHide}
          />
        )}
      </div>
      {popover === "volume" && (
        <div
          className="player-popover volume-popover"
          ref={popoverRef}
          id={popoverID}
          tabIndex={-1}
          role="dialog"
          aria-label="음량 설정"
        >
          <div className="player-popover-heading">
            <strong>음량</strong>
            <IconButton
              icon="xmark"
              label="음량 설정 닫기"
              onClick={() => closePopover(true)}
            />
          </div>
          <PlayerVolume music={music} />
        </div>
      )}
      {popover === "queue" && (
        <div
          className="player-popover queue-popover"
          ref={popoverRef}
          id={popoverID}
          tabIndex={-1}
          role="dialog"
          aria-label="재생 대기 목록"
          onDragOver={(e) => {
            if (showsHistory || !hasMusicDrag(e.dataTransfer)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(e) => {
            const payload = readMusicDrag(e.dataTransfer);
            if (showsHistory || !payload) return;
            e.preventDefault();
            const tracks = payload.ids.map(id => queueTracks?.get(id));
            if (tracks.every((track) => track !== undefined)) music.enqueueTracks(tracks, false);
          }}
        >
          <div className="player-popover-heading">
            <strong>재생 대기</strong>
            <IconButton
              icon="xmark"
              label="재생 대기 닫기"
              onClick={() => closePopover(true)}
            />
          </div>
          <div className="queue-view-switch" role="group" aria-label="대기 목록 보기">
            <button className="secondary" aria-pressed={!showsHistory} onClick={() => changeQueueView(false)}>재생 대기</button>
            <button className="secondary" aria-pressed={showsHistory} onClick={() => changeQueueView(true)}>재생 기록</button>
          </div>
          <div className="queue-scroll" ref={queueScrollRef}>
          {!shownQueue.length ? (
            <p className="queue-empty">{showsHistory ? "이 대기 목록에서 지나간 곡이 없습니다." : "대기 목록이 비어 있습니다."}</p>
          ) : (
            <ul className="queue-items" aria-label={showsHistory ? "재생 기록" : "현재 및 다음 노래"}>
              {shownQueue.map((entry, offset) => {
                const index = queueStart + offset;
                const track = queueTracks?.get(entry.trackId);
                if (!track) return null;
                const current = music.index === index;
                const action = current && music.playing ? "일시 정지" : "재생";
                const title = trackTitle(track);
                const artist = musicLabel(track.artist);
                return (
                  <Fragment key={entry.id}>
                  {current && <li className="queue-section-label">지금 재생 중</li>}
                  {offset === 1 && !showsHistory && (
                    <li className="queue-section-label queue-section-upcoming">
                      <span>다음에 재생 · {music.queue.length - music.index - 1}곡</span>
                      <button className="secondary" onClick={() => {
                        const active = music.queue[music.index];
                        const upcoming = music.queue.slice(music.index + 1);
                        if (active && confirm(`다음에 재생할 ${upcoming.length}곡을 제거할까요? 현재 곡은 유지됩니다.`)) {
                          music.clearUpcoming(upcoming.map((item) => item.id), active.id);
                        }
                      }}>지우기</button>
                    </li>
                  )}
                  <li
                    className="queue-entry"
                    data-queue-entry={entry.id}
                    draggable={index > music.index}
                    onDragStart={(e) =>
                      e.dataTransfer.setData(
                        "text/archive-queue",
                        entry.id,
                      )
                    }
                    onDragOver={(e) => {
                      if (showsHistory) return;
                      const reorder = e.dataTransfer.types.includes("text/archive-queue");
                      if (!reorder && !hasMusicDrag(e.dataTransfer)) return;
                      e.stopPropagation();
                      if (index <= music.index) {
                        e.dataTransfer.dropEffect = "none";
                        return;
                      }
                      e.preventDefault();
                      e.dataTransfer.dropEffect = reorder ? "move" : "copy";
                    }}
                    onDrop={(e) => {
                      if (showsHistory) return;
                      e.stopPropagation();
                      if (index <= music.index) return;
                      const raw = e.dataTransfer.getData("text/archive-queue");
                      if (!raw) {
                        const payload = readMusicDrag(e.dataTransfer);
                        if (!payload) return;
                        e.preventDefault();
                        const tracks = payload.ids.map(id => queueTracks?.get(id));
                        if (tracks.every(track => track !== undefined)) music.enqueueTracks(tracks, false, entry.id);
                        return;
                      }
                      e.preventDefault();
                      music.reorderQueue(raw, entry.id);
                    }}
                  >
                    <button
                      aria-label={[title, artist, action].filter(Boolean).join(" · ")}
                      aria-current={current ? "true" : undefined}
                      onClick={() => music.activateQueueEntry(entry.id)}
                    >
                      <span className="queue-artwork">
                        {track.artwork ? (
                          <img src={track.artwork} alt="" />
                        ) : (
                          <Icon name="music" />
                        )}
                      </span>
                      <span className="queue-track-text">
                        <strong title={title}>{title}</strong>
                        {artist && <small title={artist}>{artist}</small>}
                      </span>
                      {current && (
                        <Icon name={music.playing ? "pause" : "play"} />
                      )}
                    </button>
                    {index > music.index && (
                      <div className="queue-actions">
                        <button
                          aria-label={`위로: ${title}`}
                          disabled={index <= music.index + 1}
                          onClick={() => music.reorderQueue(entry.id, music.queue[index - 1].id)}
                          data-icon-button=""
                        >
                          <Icon
                            name="back"

                            className="music-move-up"
                          />
                        </button>
                        <button
                          aria-label={`아래로: ${title}`}
                          disabled={index === music.queue.length - 1}
                          onClick={() => {
                            const next = music.queue[index + 1];
                            if (next) {
                              music.reorderQueue(entry.id, next.id);
                              if (offset === shownQueue.length - 1) {
                                queueMoreFocus.current = entry.id;
                                setQueueLimit(limit => limit + 60);
                              }
                            }
                          }}
                          data-icon-button=""
                        >
                          <Icon
                            name="forward"

                            className="music-move-down"
                          />
                        </button>
                        <button
                          aria-label={`대기 목록에서 제거: ${title}`}
                          onClick={() => music.removeQueued(entry.id)}
                          data-icon-button=""
                        >
                          <Icon name="xmark" />
                        </button>
                      </div>
                    )}
                  </li>
                  </Fragment>
                );
              })}
            </ul>
          )}
          {!showsHistory && shownQueue.length > 0 && !hasUpcoming && <p className="queue-empty">다음에 재생할 곡이 없습니다.</p>}
          {queueCount > shownQueue.length && (
            <button className="secondary queue-more" onClick={() => {
              queueMoreFocus.current = music.queue[queueStart + shownQueue.length]?.id;
              setQueueLimit(limit => limit + 60);
            }} aria-label={`더 보기 · ${queueCount}곡 중 ${shownQueue.length}곡 표시`}>더 보기</button>
          )}
          </div>
        </div>
      )}
    </div>
  );
}
export { MusicLibrary as MusicModule } from "./music/MusicLibrary";
