import {thumbnailSize} from "../../lib/library-controls";
import {readPreference,savePreference} from "../../lib/appearance";
import {
  defaultPlayerPreferences,
  subtitleEncodings,
  playbackShortcut,
  reconnectMessage,
  type PlayerPreferences,
} from "../../lib/media-player";
import { codecSupport, type CodecReport } from "../../lib/media-codecs";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { repository } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import { Icon } from "../../components/Icon";
import { MoreResults } from "../../components/MoreResults";
import { Modal, Menu, itemMenuPosition, type MenuItem } from "../../components/Controls";
import "./media.css";
interface Item {
  id: string;
  title: string;
  source: string;
  kind: "photo" | "video";
  available?: boolean | null;
}
interface Track {
  id: string;
  type: string;
  title?: string;
  lang?: string;
  codec?: string;
}
type Snapshot = { active?: boolean; tracks?: Track[] } & Record<
  string,
  unknown
>;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const time = (v: unknown) => {
  const n = Math.max(0, Math.floor(num(v)));
  return `${Math.floor(n / 3600) ? Math.floor(n / 3600) + ":" : ""}${String(Math.floor(n / 60) % 60).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
};
export function MediaModule({
  query,
  notice,
  pauseMusic,
  navigationFilter,
  onNavigationFilter,
  sidebarNavigation = false,
  onManageEngines,
}: {
  navigationFilter?: string;
  onNavigationFilter?: (value: string) => void;
  sidebarNavigation?: boolean;
  onManageEngines?: () => void;
  query: string;
  notice: (s: string) => void;
  pauseMusic: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]),
    [engine, setEngine] = useState(false),
    [snapshot, setSnapshot] = useState<Snapshot>({}),
    [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [photo, setPhoto] = useState<Item>(),
    [urlOpen, setUrlOpen] = useState(false),
    [url, setUrl] = useState(""),
    [kind, setKind] = useState("video"),
    [localFilter, setLocalFilter] = useState("all"),
    [details, setDetails] = useState(false),
    [page, setPage] = useState(0);
  const [size, setSize] = useState(() => {
    return thumbnailSize(readPreference("media.grid", "180"));
  });
  const [sourceInfo,setSourceInfo]=useState<Item|null>(null);
  const [itemMenu,setItemMenu]=useState<{item:Item;x:number;y:number}|null>(null);
  const [preferences, setPreferences] = useState<PlayerPreferences>(
    defaultPlayerPreferences,
  );
  const [report, setReport] = useState("");
  const filter = navigationFilter ?? localFilter;
  const setFilter = onNavigationFilter ?? setLocalFilter;
  useEffect(() => {
    if (filter === "photo" || filter === "video") setKind(filter);
  }, [filter]);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const busyRef = useRef(false),
    playerRef = useRef<HTMLElement>(null);
  const [codecReport, setCodecReport] = useState<CodecReport | null>(null);
  const live = useRef(true),
    epoch = useRef(repository.session().epoch),
    version = useRef(0),
    queue = useRef<{ action: string; value?: unknown }[]>([]),
    draining = useRef(false);
  const call = useCallback(
    <T,>(action: string, value?: unknown) =>
      invoke<T>("media_command", { session: epoch.current, action, value }),
    [],
  );
  const load = useCallback(async () => {
    const r = await call<{
      items: Item[];
      engineReady: boolean;
      current?: string;
      snapshot?: Snapshot;
      preferences?: PlayerPreferences;
      report?: Parameters<typeof reconnectMessage>[0];
    }>("library");
    if (live.current) {
      setItems(r.items);
      if (r.preferences) setPreferences(r.preferences);
      setEngine(r.engineReady);
      if (r.current) {
        setSelected(r.current);
        if (r.snapshot) setSnapshot(r.snapshot);
      } else {
        setSelected("");
        setSnapshot(r.snapshot ?? {});
      }
    }
  }, [call]);
  useEffect(() => {
    live.current = true;
    if (isDesktop) void load().catch((e) => setError(String(e)));
    return () => {
      live.current = false;
    };
  }, [load]);
  useEffect(() => {
    setPage(0);
  }, [query, filter]);
  useEffect(() => {
    if (!selected || !isDesktop) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const ticket = version.current;
      try {
        const r = await call<Snapshot>("snapshot");
        if (!stopped && ticket === version.current) {
          setSnapshot(r);
          if (r.preferences) setPreferences(r.preferences as PlayerPreferences);
          if ("current" in r) setSelected(String(r.current ?? ""));
        }
      } catch (e) {
        if (!stopped) setError(String(e));
      }
      if (!stopped) timer = setTimeout(poll, document.hidden ? 2000 : 500);
    };
    timer = setTimeout(poll, 500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [selected, call]);
  async function work(fn: () => Promise<unknown>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (live.current) setError(String(e));
    } finally {
      busyRef.current = false;
      if (live.current) setBusy(false);
    }
  }
  function control(action: string, value?: unknown) {
    version.current++;
    if (
      ["seek", "speed", "volume", "sub-delay", "preferences"].includes(action)
    )
      queue.current = queue.current.filter((r) => r.action !== action);
    if (queue.current.length >= 64) return;
    queue.current.push({ action, value });
    if (draining.current) return;
    draining.current = true;
    void (async () => {
      try {
        while (queue.current.length) {
          const r = queue.current.shift()!,
            ticket = version.current;
          if (!live.current && r.action !== "preferences") continue;
          try {
            const next = await call<Snapshot>(r.action, r.value);
            if (live.current && ticket === version.current && next) {
              setSnapshot(next);
              if ("current" in next) setSelected(String(next.current ?? ""));
              if (next.preferences)
                setPreferences(next.preferences as PlayerPreferences);
              setError("");
            }
          } catch (e) {
            if (live.current) {
              setError(String(e));
              if (r.action === "preferences") await load().catch(() => {});
            }
          }
        }
      } finally {
        draining.current = false;
      }
    })();
  }
  function open(item: Item) {
    if (item.kind === "photo") {
      setPhoto(item);
      return;
    }
    version.current++;
    queue.current = [];
    void work(async () => {
      let r: Snapshot;
      try {
        r = await call<Snapshot>("open", item.id);
      } catch (e) {
        await load().catch(() => {});
        throw e;
      }
      pauseMusic();
      if (live.current) {
        setSnapshot(r);
        if (r.preferences) setPreferences(r.preferences as PlayerPreferences);
        setSelected(item.id);
        setItems((old) =>
          old.map((i) => (i.id === item.id ? { ...i, available: true } : i)),
        );
      }
    });
  }
  async function manage(action: string, value?: unknown) {
    await work(async () => {
      const r = await call<{ report?: Parameters<typeof reconnectMessage>[0] }>(
        action,
        value,
      );
      const message = reconnectMessage(r?.report);
      if (message) setReport(message);
      await load();
    });
  }
  function setting(patch: Partial<PlayerPreferences>) {
    const next = { ...preferencesRef.current, ...patch };
    preferencesRef.current = next;
    setPreferences(next);
    control("preferences", next);
  }
  useEffect(() => {
    if (!selected) return;
    const key = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        e.target.closest(
          'input,select,textarea,button,summary,a,dialog,[contenteditable="true"],[role="dialog"]',
        )
      )
        return;
      const c = playbackShortcut(e);
      if (c) {
        e.preventDefault();
        control(c.action, c.value);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selected]);
  const shown = items.filter(
      (i) =>
        (filter === "all" ||
          i.kind === filter ||
          (filter === "missing" && i.available === false)) &&
        i.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    ),
    duration = num(snapshot.duration),
    position = num(snapshot["time-pos"]);
  function mediaItems(item:Item):MenuItem[] {
    return [
      {label:"열기",action:()=>{if(!busyRef.current)open(item);}},
      ...(!/^https?:/.test(item.source)?[
        {label:"원본 위치 보기",action:()=>setSourceInfo(item)},
        {label:"파일 다시 연결…",action:()=>{if(!busyRef.current)void manage("relink-file",item.id);}},
        {label:"폴더 다시 연결…",action:()=>{if(!busyRef.current)void manage("relink-folder",item.id);}},
      ]:[]),
      {label:"다른 이름으로 저장…",separator:true,action:()=>void work(async()=>{const saved=await call("save",item.id);if(saved===true)notice("미디어를 저장했습니다.");})},
      {label:"목록에서 제거",danger:true,separator:true,action:()=>{
        if(busyRef.current || !confirm("목록에서 제거할까요? 원본 파일은 유지됩니다."))return;
        void work(async()=>{await call("remove",item.id);if(item.id===selected){control("stop");setSelected("");}await load();});
      }},
    ];
  }
  return (
    <main className="module-pane media-pane">
      <header className="module-header">
        <div>
          <h1>
            {filter === "photo"
              ? "사진"
              : filter === "video"
                ? "동영상"
                : "사진 및 동영상"}
          </h1>
          <p>{shown.length}개의 항목</p>
        </div>
        <div className="form-row">
          <button
            className="secondary"
            disabled={busy || !isDesktop}
            onClick={() =>
              void work(async () => {
                await call("add-files");
                await load();
              })
            }
          >
            <Icon name="plus" />
            파일 추가…
          </button>
          <button
            className="secondary"
            disabled={busy || !isDesktop}
            onClick={() => void manage("add-folder")}
          >
            폴더 추가…
          </button>
          <button
            className="secondary"
            disabled={!isDesktop}
            onClick={() => setUrlOpen(true)}
          >
            <Icon name="link" />
            미디어 URL…
          </button>
        </div>
      </header>
      <div className="media-content">
        {!isDesktop && (
          <p role="status">
            네이티브 동영상 엔진과 파일 보관함은 Windows 앱에서 사용할 수
            있습니다.
          </p>
        )}
        {!engine && (
          <div className="media-engine-notice" role="status">
            <Icon name="play" />
            <p>
              사진은 바로 볼 수 있습니다. 동영상을 재생하려면 추가 기능에서 영상
              엔진을 설치하세요.
            </p>
            {onManageEngines && (
              <button className="secondary" onClick={onManageEngines}>
                추가 기능 설정…
              </button>
            )}
          </div>
        )}
        <details className="media-library-help">
          <summary>파일 관리 안내</summary>
          <p>
            폴더 추가는 선택한 폴더의 동영상을 등록하며 하위 폴더는 자동으로
            포함하지 않습니다. 누락 파일 검색은 선택한 폴더 아래에서 찾습니다.
          </p>
        </details>
        {!sidebarNavigation && (
          <label>
            보기
            <select
              aria-label="미디어 보기"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">전체</option>
              <option value="photo">사진</option>
              <option value="video">동영상</option>
              <option value="missing">누락 파일</option>
            </select>
          </label>
        )}
        <div className="form-row">
          <button
            className="secondary"
            disabled={busy || !isDesktop}
            onClick={() => void manage("check-files")}
          >
            파일 상태 확인
          </button>
          <button
            className="secondary"
            disabled={busy || !isDesktop}
            onClick={() => void manage("find-missing")}
          >
            누락 파일 찾기…
          </button>
        </div>
        {report && <p role="status">{report}</p>}
        <details className="media-preferences">
          <summary>재생 엔진 관리</summary>
          <div className="form-row">
            {" "}
            <button
              className="secondary"
              disabled={busy || !isDesktop}
              onClick={() =>
                void work(async () => {
                  const r = await call("engine");
                  if (r) {
                    await load();
                    notice("libmpv 엔진을 연결했습니다.");
                  }
                })
              }
            >
              재생 엔진…
            </button>
            <button
              className="secondary"
              disabled={busy || !isDesktop}
              onClick={() =>
                void work(async () => {
                  await call("bundled-engine");
                  setSelected("");
                  setSnapshot({});
                  await load();
                  notice("다운로드한 동영상 엔진을 연결했습니다.");
                })
              }
            >
              다운로드한 엔진 사용
            </button>
            <button
              className="secondary"
              disabled={!isDesktop || busy || !engine}
              onClick={() =>
                void work(async () => {
                  setCodecReport(await call<CodecReport>("codecs"));
                })
              }
            >
              코덱 지원 확인
            </button>
          </div>
        </details>
        <details className="media-preferences">
          <summary>재생 · 자막 설정</summary>
          <div className="media-fields">
            <label>
              <input
                type="checkbox"
                checked={preferences.resume}
                disabled={busy || !isDesktop}
                onChange={(e) => void setting({ resume: e.target.checked })}
              />
              영상별 이어보기
            </label>
            <label>
              <input
                type="checkbox"
                checked={preferences.folderQueue}
                disabled={busy || !isDesktop}
                onChange={(e) =>
                  void setting({ folderQueue: e.target.checked })
                }
              />
              같은 폴더의 등록된 영상으로 대기열 구성
            </label>
            <label>
              <input
                type="checkbox"
                checked={preferences.autoNext}
                disabled={busy || !isDesktop}
                onChange={(e) => void setting({ autoNext: e.target.checked })}
              />
              끝나면 다음 영상 자동 재생
            </label>
            <label>
              자막 크기
              <select
                aria-label="자막 크기"
                value={preferences.subScale}
                disabled={busy || !isDesktop}
                onChange={(e) => setting({ subScale: Number(e.target.value) })}
              >
                {[0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </label>
            <label>
              자막 위치 (0=위, 100=아래)
              <input
                aria-label="자막 위치"
                type="range"
                min="0"
                max="100"
                value={preferences.subPos}
                disabled={busy || !isDesktop}
                onChange={(e) =>
                  void setting({ subPos: Number(e.target.value) })
                }
              />
            </label>
            <label>
              자막 인코딩
              <select
                aria-label="자막 인코딩"
                value={preferences.subCodepage}
                disabled={busy || !isDesktop}
                onChange={(e) => void setting({ subCodepage: e.target.value })}
              >
                {subtitleEncodings.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={preferences.forceStyle}
                disabled={busy || !isDesktop}
                onChange={(e) => void setting({ forceStyle: e.target.checked })}
              />
              ASS 지정 서식보다 크기·위치 우선
            </label>
          </div>
          <p>
            인코딩은 외부 텍스트 자막에 적용합니다. 이미 연 자막은 아래 ‘외부
            자막 다시 읽기’를 누르세요. ASS 서식 강제는 원래 자막 배치를 바꿀 수
            있습니다.
          </p>
        </details>
        {error && <p role="alert">{error}</p>}
        {!!snapshot.playbackError && (
          <p role="alert">{String(snapshot.playbackError)}</p>
        )}
        {!!selected && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => control("retry-software")}
          >
            소프트웨어 디코딩으로 다시 열기
          </button>
        )}
        {selected && (
          <section
            className="media-player"
            aria-label="동영상 재생 조절"
            ref={playerRef}
            tabIndex={0}
          >
            <h2>
              {String(
                snapshot["media-title"] ||
                  items.find((i) => i.id === selected)?.title ||
                  "동영상",
              )}
            </h2>
            <p>
              영상은 별도의 네이티브 창에서 재생됩니다. 마우스를 움직이면
              조작부가 나타나고 1.5초 뒤 숨겨집니다.
            </p>
            {num(snapshot.resumedFrom) > 0 && (
              <p role="status">{time(snapshot.resumedFrom)}부터 이어보는 중</p>
            )}
            <div className="form-row">
              <button className="secondary" onClick={() => control("previous")}>
                <Icon name="previous" />
                이전 영상
              </button>
              <button className="secondary" onClick={() => control("next")}>
                <Icon name="next" />
                다음 영상
              </button>
              <button className="secondary" onClick={() => control("restart")}>
                처음부터
              </button>
              <button
                className="secondary"
                disabled={
                  busy ||
                  !items.some(
                    (i) => i.id === selected && !/^https?:/.test(i.source),
                  )
                }
                onClick={() => void manage("folder-queue", selected)}
              >
                같은 폴더 불러오기
              </button>
            </div>
            <div className="form-row">
              <button className="secondary" onClick={() => control("pause")}>
                <Icon name={snapshot.pause === "yes" ? "play" : "pause"} />
                {snapshot.pause === "yes" ? "재생" : "일시 정지"}
              </button>
              <button className="secondary" onClick={() => control("stop")}>
                정지
              </button>
              <button
                className="secondary"
                onClick={() => control("fullscreen")}
              >
                전체 화면
              </button>
              <button
                className="secondary"
                onClick={() => control("subtitle-add")}
              >
                자막 파일…
              </button>
              <button
                className="secondary"
                onClick={() => control("subtitle-reload")}
              >
                외부 자막 다시 읽기
              </button>
              <button
                className="secondary"
                onClick={() => control("screenshot")}
              >
                프레임 저장…
              </button>
              <button
                className="secondary"
                onClick={() => setDetails(!details)}
              >
                재생 정보
              </button>
            </div>
            <label>
              재생 위치 {time(position)} / {time(duration)}
              <input
                aria-label="동영상 재생 위치"
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={Math.min(position, duration || 1)}
                disabled={!duration}
                onChange={(e) => control("seek", +e.target.value)}
              />
            </label>
            <div className="media-fields">
              <label>
                속도
                <select
                  aria-label="동영상 재생 속도"
                  value={num(snapshot.speed) || 1}
                  onChange={(e) => control("speed", +e.target.value)}
                >
                  {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
              </label>
              <label>
                음량
                <input
                  aria-label="동영상 음량"
                  type="range"
                  min={0}
                  max={100}
                  value={num(snapshot.volume)}
                  onChange={(e) => control("volume", +e.target.value)}
                />
              </label>
              {(["audio", "sub"] as const).map((type) => (
                <label key={type}>
                  {type === "audio" ? "오디오 트랙" : "자막 트랙"}
                  <select
                    aria-label={type === "audio" ? "오디오 트랙" : "자막 트랙"}
                    value={String(
                      snapshot[type === "audio" ? "aid" : "sid"] || "no",
                    )}
                    onChange={(e) =>
                      control(
                        type === "audio" ? "aid" : "sid",
                        e.target.value === "no" ? -1 : +e.target.value,
                      )
                    }
                  >
                    <option value="no">끔</option>
                    {(snapshot.tracks ?? [])
                      .filter((t) => t.type === type)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title || t.lang || t.codec || t.id}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
              <label>
                자막 지연(초)
                <input
                  type="number"
                  min={-600}
                  max={600}
                  step={0.1}
                  value={num(snapshot["sub-delay"])}
                  onChange={(e) => control("sub-delay", +e.target.value)}
                />
              </label>
              <label>
                디코딩
                <select
                  aria-label="디코딩"
                  defaultValue="auto"
                  onChange={(e) => control("hwdec", e.target.value)}
                >
                  <option value="auto">하드웨어 자동 선택</option>
                  <option value="d3d11va">D3D11VA</option>
                  <option value="d3d11va-copy">D3D11VA 호환 모드</option>
                  <option value="no">소프트웨어</option>
                </select>
              </label>
            </div>
            <details className="media-shortcuts">
              <summary>키보드 · 마우스 조작</summary>
              <p>
                Space 일시 정지 · ←/→ 5초 이동 · F 전체 화면 · M 음소거 · N/P
                다음/이전 영상. 영상 창에서 더블클릭은 전체 화면, 한 번 클릭은
                일시 정지, 휠/↑↓는 음량, Esc는 전체 화면 해제입니다.
              </p>
              <p>
                영상 창의 하단 조작부는 내장 mpv 컨트롤이며 Apple 네이티브
                컴포넌트는 아닙니다.
              </p>
            </details>
            {Array.isArray(snapshot.playlist) &&
              snapshot.playlist.length > 0 && (
                <details className="media-playlist" open>
                  <summary>재생 대기열 ({snapshot.playlist.length})</summary>
                  <ol>
                    {(
                      snapshot.playlist as {
                        id: string;
                        title: string;
                        available?: boolean;
                      }[]
                    ).map((i) => (
                      <li key={i.id}>
                        <button
                          className="secondary"
                          aria-current={i.id === selected ? "true" : undefined}
                          disabled={busy || i.available === false}
                          onClick={() => control("queue-open", i.id)}
                        >
                          {i.id === selected && <Icon name="play" />}
                          {i.title}
                          {i.available === false ? " · 누락" : ""}
                        </button>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            {snapshot["eof-reached"] === "yes" && (
              <p role="status">재생이 끝났습니다.</p>
            )}
            {details && (
              <dl className="media-stats">
                {Object.entries({
                  엔진: "mpv-version",
                  "영상 코덱": "video-codec",
                  "오디오 코덱": "audio-codec-name",
                  "실제 하드웨어 디코더": "hwdec-current",
                  "GPU 출력": "vo",
                  너비: "video-params/w",
                  높이: "video-params/h",
                  "원본 FPS": "container-fps",
                  "출력 FPS": "estimated-vf-fps",
                  "렌더링 드롭": "frame-drop-count",
                  "디코더 드롭": "decoder-frame-drop-count",
                  "A/V 오차(초)": "avsync",
                }).map(([label, key]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{String(snapshot[key] ?? "—")}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        )}
        {!shown.length && (
          <div className="empty-state">
            <Icon name="photo" scale="empty" />
            <p>사진이나 동영상을 추가하세요.</p>
          </div>
        )}
        {shown.length>0&&<div className="gallery-tools">
          <span>{filter==="video"?"동영상":filter==="photo"?"사진":"전체"} · {shown.length.toLocaleString("ko-KR")}개</span>
          <label>썸네일 크기
            <input type="range" min={120} max={240} step={30} value={size}
              aria-valuetext={size+"픽셀"} onChange={e=>{
                const next=e.currentTarget.valueAsNumber;
                setSize(next); savePreference("media.grid",String(next));
              }}/>
          </label>
        </div>}
        <div className="media-grid" style={{gridTemplateColumns:"repeat(auto-fill,minmax(min(100%, "+size+"px),1fr))"}}>
          {shown.slice(0,(page+1)*100).map((item) => (
            <article
              key={item.id}
              onContextMenu={(event) => {
                const position = itemMenuPosition(event);
                if (position) setItemMenu({ item, ...position });
              }}
              onKeyDown={(event) => {
                const position = itemMenuPosition(event);
                if (position) setItemMenu({ item, ...position });
              }}
            >
              <button
                className="media-open"
                disabled={busy}
                onClick={() => open(item)}
              >
                <span className="media-thumbnail">
                  {item.kind === "photo" ? (
                    <img
                      loading="lazy"
                      src={convertFileSrc(item.source)}
                      alt=""
                    />
                  ) : (
                    <Icon name="play" scale="artwork" />
                  )}
                </span>
                <strong>{item.title}</strong>
                {item.available === false && (
                  <span>파일 누락 · 드라이브 연결 확인</span>
                )}
              </button>
              <button className="icon-button media-item-more" aria-label={`${item.title} 더보기`} disabled={busy} onClick={event=>{const rect=event.currentTarget.getBoundingClientRect();setItemMenu({item,x:rect.right-228,y:rect.bottom});}}><Icon name="ellipsis"/></button>
            </article>
          ))}
        </div>
        <MoreResults shown={Math.min(shown.length,(page+1)*100)} count={shown.length} label="미디어" onMore={()=>setPage(value=>value+1)}/>
        {itemMenu&&<Menu restoreFocus x={itemMenu.x} y={itemMenu.y} onClose={()=>setItemMenu(null)} items={mediaItems(itemMenu.item)}/>}

      </div>
      {sourceInfo&&<Modal title="원본 위치" onClose={()=>setSourceInfo(null)}><p className="media-source">{sourceInfo.source}</p><p className="muted">파일이 이동했다면 항목의 더보기에서 다시 연결하세요. 폴더 연결은 이 파일이 있던 폴더 아래의 누락 항목만 상대 경로로 찾습니다.</p></Modal>}
      {urlOpen && (
        <Modal
          title="미디어 URL 추가"
          onClose={() => {
            if (!busy) setUrlOpen(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void work(async () => {
                await call("add-url", { url, kind });
                await load();
                setUrlOpen(false);
                setUrl("");
              });
            }}
          >
            <label>
              유형
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="video">동영상</option>
                <option value="photo">사진</option>
              </select>
            </label>
            <label>
              미디어 주소
              <input
                type="url"
                required
                maxLength={4096}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <p>
              직접 열 수 있는 HTTP·HTTPS 주소를 입력하세요. URL 사진은 15MB까지
              앱에 복사합니다.
            </p>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              추가
            </button>
          </form>
        </Modal>
      )}
      {codecReport && (
        <Modal title="재생 코덱" onClose={() => setCodecReport(null)}>
          <p>
            엔진 {codecReport.version ?? "미제공"} · FFmpeg{" "}
            {codecReport.ffmpeg ?? "미제공"}
          </p>
          <p>
            연결한 엔진에 등록된 디코더 기준입니다. GPU 가속 가능 여부와 실제
            파일 재생 성공을 보장하는 표시는 아닙니다.
          </p>
          {!codecReport.known && (
            <p role="status">
              이 엔진에서 디코더 목록을 읽지 못했습니다. 지원 여부를 확인할 수
              없습니다.
            </p>
          )}
          <dl>
            {codecSupport(codecReport).map((c) => (
              <div key={c.name}>
                <dt>{c.name}</dt>
                <dd>
                  {c.supported === null
                    ? "확인 불가"
                    : c.supported
                      ? "디코더 있음"
                      : "없음·엔진 교체 필요"}
                </dd>
              </div>
            ))}
          </dl>
          <p>
            하드웨어 실패 시 소프트웨어 전환:{" "}
            {codecReport.fallbackConfigured
              ? "명시 설정됨"
              : "엔진 기본 설정 확인 필요"}
          </p>
          <details>
            <summary>전체 디코더 ({codecReport.decoders.length})</summary>
            <ul>
              {codecReport.decoders.map((d, i) => (
                <li key={i}>
                  {d.codec} · {d.decoder} · {d.description}
                </li>
              ))}
            </ul>
          </details>
          <p>
            코덱이 부족하면 최신 Windows 64비트 libmpv의 폭넓은 코덱을 포함한
            배포본으로 재생 엔진을 교체하세요.
          </p>
        </Modal>
      )}
      {photo && (
        <Modal
          title={photo.title}
          className="photo-viewer"
          onClose={() => setPhoto(undefined)}
        >
          <img src={convertFileSrc(photo.source)} alt={photo.title} />
          <button
            className="secondary"
            onClick={(e) =>
              void e.currentTarget.closest("dialog")?.requestFullscreen()
            }
          >
            전체 화면
          </button>
        </Modal>
      )}
    </main>
  );
}
