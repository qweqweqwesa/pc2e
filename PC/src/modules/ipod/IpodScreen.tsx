import { WindowedList } from "../../components/WindowedList";
import { useEffect, useRef, useState, useMemo } from "react";
import { Icon } from "../../components/Icon";
import "./ipod.css";
export interface IpodTrack {
  id: string;
  name: string;
  album: string;
  artist?: string;
}
export interface IpodCatalogue {
  tracks: IpodTrack[];
  playlists: { id: string; name: string; trackIds: string[] }[];
}
export interface IpodPlayback {
  ready: boolean;
  playing: boolean;
  trackId?: string;
  title?: string;
  artist?: string;
  album?: string;
  artwork?: string;
  progress: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeat: string;
  index: number;
  count: number;
}
export type IpodAction = (action: string, value?: unknown) => void;
const time = (n: number) => {
  n = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
};
type Page = {
  kind:
    | "home"
    | "music"
    | "songs"
    | "albums"
    | "playlists"
    | "album"
    | "playlist"
    | "playing"
    | "settings";
  name?: string;
  id?: string;
};
export function IpodScreen({
  snapshot: s,
  catalogue: c,
  onAction,
  onClose,
}: {
  snapshot: IpodPlayback;
  catalogue: IpodCatalogue;
  onAction: IpodAction;
  onClose: () => void;
}) {
  const [pages, setPages] = useState<Page[]>([{ kind: "playing" }]),
    [cursor, setCursor] = useState(0),
    [centre, setCentre] = useState<"progress" | "volume" | "options">(
      "progress",
    );
  const [listHeight, setListHeight] = useState(280);
  const root = useRef<HTMLElement>(null),
    list = useRef<HTMLDivElement>(null);
  const p = pages.at(-1)!,
    byId = useMemo(() => new Map(c.tracks.map((t) => [t.id, t])), [c.tracks]),
    albums = useMemo(
      () =>
        [...new Set(c.tracks.map((t) => t.album))].sort((a, b) =>
          a.localeCompare(b, "ko"),
        ),
      [c.tracks],
    );
  const push = (page: Page) => {
    setPages((a) => [...a, page]);
    setCursor(0);
  };
  const back = () => {
    setCursor(0);
    setPages((a) => (a.length > 1 ? a.slice(0, -1) : [{ kind: "home" }]));
  };
  let rows: { id: string; label: string; next: () => void; arrow?: boolean }[] =
    [];
  if (p.kind === "home")
    rows = [
      {
        id: "music",
        label: "음악",
        arrow: true,
        next: () => push({ kind: "music" }),
      },
      {
        id: "shuffle",
        label: "노래 임의 재생",
        next: () => {
          if (!s.shuffle) onAction("shuffle");
          if (c.tracks[0])
            onAction("select-list", {
              ids: c.tracks.map((t) => t.id),
              first: Math.floor(Math.random() * c.tracks.length),
            });
          push({ kind: "playing" });
        },
      },
      {
        id: "settings",
        label: "설정",
        arrow: true,
        next: () => push({ kind: "settings" }),
      },
      {
        id: "playing",
        label: "재생 중",
        arrow: true,
        next: () => push({ kind: "playing" }),
      },
    ];
  if (p.kind === "music")
    rows = [
      {
        id: "playlists",
        label: "재생목록",
        arrow: true,
        next: () => push({ kind: "playlists" }),
      },
      {
        id: "albums",
        label: "앨범",
        arrow: true,
        next: () => push({ kind: "albums" }),
      },
      {
        id: "songs",
        label: "노래",
        arrow: true,
        next: () => push({ kind: "songs" }),
      },
      {
        id: "playing",
        label: "재생 중",
        arrow: true,
        next: () => push({ kind: "playing" }),
      },
    ];
  if (p.kind === "albums")
    rows = albums.map((a) => ({
      id: a,
      label: a,
      arrow: true,
      next: () => push({ kind: "album", name: a }),
    }));
  if (p.kind === "playlists")
    rows = c.playlists.map((a) => ({
      id: a.id,
      label: a.name,
      arrow: true,
      next: () => push({ kind: "playlist", name: a.name, id: a.id }),
    }));
  if (["songs", "album", "playlist"].includes(p.kind)) {
    const ids =
      p.kind === "playlist"
        ? c.playlists.find((l) => l.id === p.id)?.trackIds
        : undefined;
    const tracks =
      p.kind === "playlist"
        ? (ids ?? [])
            .map((id) => byId.get(id))
            .filter((t): t is IpodTrack => !!t)
        : p.kind === "album"
          ? c.tracks.filter((t) => t.album === p.name)
          : c.tracks;
    rows = tracks.map((t) => ({
      id: t.id,
      label: t.name,
      next: () => {
        onAction("select-list", {
          ids: tracks.map((t) => t.id),
          first: tracks.findIndex((x) => x.id === t.id),
        });
        push({ kind: "playing" });
      },
    }));
  }
  if (p.kind === "settings")
    rows = [
      {
        id: "shuffle",
        label: `임의 재생     ${s.shuffle ? "켬" : "끔"}`,
        next: () => onAction("shuffle"),
      },
      {
        id: "repeat",
        label: `반복     ${{ off: "끔", all: "전체", one: "한 곡" }[s.repeat] ?? "끔"}`,
        next: () => onAction("repeat"),
      },
      {
        id: "main",
        label: "기본 창으로 돌아가기",
        next: () => onAction("show-main"),
      },
    ];
  useEffect(() => {
    setCursor((n) => Math.min(n, Math.max(0, rows.length - 1)));
  }, [p.kind, p.id, p.name, rows.length]);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor]);
  useEffect(() => {
    const id = requestAnimationFrame(() => root.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [p.kind, p.id, p.name]);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const r = new ResizeObserver(() => setListHeight(el.clientHeight || 280));
    r.observe(el);
    return () => r.disconnect();
  }, [p.kind]);
  const title =
    p.kind === "playing"
      ? "재생 중"
      : p.name ||
        (
          {
            home: "iPod",
            music: "음악",
            songs: "노래",
            albums: "앨범",
            playlists: "재생목록",
            settings: "설정",
          } as Record<string, string>
        )[p.kind] ||
        "iPod";
  return (
    <main
      ref={root}
      className="ipod-screen"
      tabIndex={0}
      aria-label="iPod 화면 미니플레이어"
      onKeyDown={(e) => {
        if (
          (e.target as HTMLElement).matches("input,button:not([role=option])")
        )
          return;
        if (e.key === "Escape" || e.key === "Backspace") {
          e.preventDefault();
          back();
        } else if (e.key === " ") {
          e.preventDefault();
          onAction("toggle");
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          if (p.kind !== "playing")
            setCursor((n) =>
              Math.max(
                0,
                Math.min(rows.length - 1, n + (e.key === "ArrowDown" ? 1 : -1)),
              ),
            );
          else
            onAction(
              "volume",
              Math.max(
                0,
                Math.min(1, s.volume + (e.key === "ArrowUp" ? 0.05 : -0.05)),
              ),
            );
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (p.kind === "playing")
            setCentre((v) =>
              v === "progress"
                ? "volume"
                : v === "volume"
                  ? "options"
                  : "progress",
            );
          else rows[cursor]?.next();
        } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          if (p.kind === "playing")
            onAction(e.key === "ArrowRight" ? "next" : "previous");
          else if (e.key === "ArrowRight") rows[cursor]?.next();
          else back();
        }
      }}
    >
      <header className="ipod-status" data-tauri-drag-region>
        <button
          className="ipod-menu"
          onClick={back}
          aria-label="iPod 메뉴로 돌아가기"
        >
          <Icon name="back" />
        </button>
        <strong data-tauri-drag-region>{title}</strong>
        <span className="ipod-status-icons">
          {s.playing && <Icon name="play" />}
          <span title="PC의 음악 플레이어">PC</span>
          <button
            className="ipod-close"
            onClick={onClose}
            aria-label="iPod 미니플레이어 닫기"
          >
            <Icon name="xmark" />
          </button>
        </span>
      </header>
      {!s.ready ? (
        <div className="ipod-wait">기본 플레이어에 연결하는 중…</div>
      ) : p.kind === "playing" ? (
        <section className="ipod-now">
          <div className="ipod-counter">
            {s.count ? `${s.index + 1} / ${s.count}` : "0 / 0"}
            <span>
              {s.shuffle && <Icon name="shuffle" />}
              {s.repeat !== "off" && (
                <Icon name={s.repeat === "one" ? "repeatOne" : "repeat"} />
              )}
            </span>
          </div>
          <div className="ipod-now-main">
            <div className="ipod-cover">
              {s.artwork ? (
                <img src={s.artwork} alt="앨범 표지" />
              ) : (
                <Icon name="music" scale="empty" />
              )}
            </div>
            <div className="ipod-track">
              <strong>{s.title || "재생 중인 음악 없음"}</strong>
              <span>{s.artist || ""}</span>
              <span>{s.album || "음악 메뉴에서 노래를 선택하세요"}</span>
            </div>
          </div>
          <div
            className="ipod-centre"
            onDoubleClick={() =>
              setCentre((v) => (v === "progress" ? "volume" : "progress"))
            }
          >
            {centre === "progress" ? (
              <>
                <input
                  aria-label="iPod 재생 위치"
                  type="range"
                  min={0}
                  max={s.duration || 1}
                  step={0.1}
                  disabled={!s.duration}
                  value={Math.min(s.progress, s.duration || 1)}
                  onChange={(e) => onAction("seek", +e.target.value)}
                />
                <div className="ipod-times">
                  <span>{time(s.progress)}</span>
                  <span>−{time(s.duration - s.progress)}</span>
                </div>
              </>
            ) : centre === "volume" ? (
              <label>
                음량
                <input
                  aria-label="iPod 음량"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={s.volume}
                  onChange={(e) => onAction("volume", +e.target.value)}
                />
              </label>
            ) : (
              <div className="ipod-options">
                <button onClick={() => onAction("shuffle")}>
                  임의 재생 {s.shuffle ? "켬" : "끔"}
                </button>
                <button onClick={() => onAction("repeat")}>
                  반복{" "}
                  {s.repeat === "off"
                    ? "끔"
                    : s.repeat === "one"
                      ? "한 곡"
                      : "전체"}
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <div
          className={`ipod-browser ${p.kind === "home" || p.kind === "music" ? "ipod-split" : ""}`}
        >
          <div
            className="ipod-list"
            ref={list}
            role="listbox"
            aria-label={title}
          >
            {rows.length ? (
              <WindowedList
                key={p.kind + (p.id ?? p.name ?? "")}
                items={rows}
                height={32}
                viewportHeight={listHeight}
                activeIndex={cursor}
                render={(r, i) => (
                  <button
                    key={r.id}
                    role="option"
                    aria-selected={cursor === i}
                    onPointerMove={() => setCursor(i)}
                    onClick={r.next}
                  >
                    <span>{r.label}</span>
                    {r.arrow && <Icon name="forward" />}
                  </button>
                )}
              />
            ) : (
              <p>항목이 없습니다.</p>
            )}
          </div>
          {(p.kind === "home" || p.kind === "music") && (
            <div className="ipod-menu-art">
              {s.artwork ? (
                <img src={s.artwork} alt="" />
              ) : (
                <Icon name="music" scale="empty" />
              )}
            </div>
          )}
        </div>
      )}
      {p.kind === "playing" && (
        <footer className="ipod-transport">
          <button onClick={back}>MENU</button>
          <button
            aria-label="iPod 이전 곡"
            onClick={() => onAction("previous")}
          >
            <Icon name="previous" />
          </button>
          <button
            aria-label={s.playing ? "iPod 일시 정지" : "iPod 재생"}
            onClick={() => onAction("toggle")}
          >
            <Icon name={s.playing ? "pause" : "play"} />
          </button>
          <button aria-label="iPod 다음 곡" onClick={() => onAction("next")}>
            <Icon name="next" />
          </button>
          <button
            aria-label="iPod 표시 전환"
            onClick={() =>
              setCentre((v) =>
                v === "progress"
                  ? "volume"
                  : v === "volume"
                    ? "options"
                    : "progress",
              )
            }
          >
            표시
          </button>
        </footer>
      )}
    </main>
  );
}
