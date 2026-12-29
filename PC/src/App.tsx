import { readMenu, type MenuEntry } from "./modules/FeaturePacks";
import { openUrl as openPackUrl } from "@tauri-apps/plugin-opener";
import { usePower } from "./core/power";
import {
  Home,
  titles as moduleNames,
  takeDestination,
  type Destination,
} from "./modules/Home";
import { LocalShare } from "./modules/LocalShare";
import { ModulePanel, readLayout, visibleModules } from "./modules/ModulePanel";
import "./modules/manager.css";
import { useNativeSearch } from "./lib/native-browse";
import { AppContextMenu } from "./components/AppContextMenu";

import { musicAlbumKey } from "./lib/music-library";
import { useSectionNavigation } from "./lib/section-navigation";
import {
  AppFeedback,
  FeedbackHistory,
  useAppFeedback,
  type AppIssue,
} from "./components/AppFeedback";
import {
  type PlaylistCreation,
  type PlaylistRequest,
} from "./modules/music/PlaylistAddButton";
import { AppSidebar } from "./AppSidebar";
import type { SettingsPage } from "./components/SettingsWindow";
import { AppSettings } from "./AppSettings";
import { resolveStart } from "./lib/history";
import {
  useAppearance,
  readPreference,
  savePreference,
} from "./lib/appearance";
import { useShellKeys } from "./lib/shell-keys";
import { listen } from "@tauri-apps/api/event";
import {
  IpodBridge,
  openIpod,
  ipodSnapshot,
  ipodCatalogue,
  ipodControl,
} from "./modules/ipod/IpodBridge";
import { IpodScreen } from "./modules/ipod/IpodScreen";
import { useCalendarReminders } from "./modules/calendar/useCalendarReminders";
import { isDesktop } from "./lib/desktop";
import { UnifiedSearch } from "./components/UnifiedSearch";
import type { SearchHit, SearchTarget } from "./lib/unified-search";
import { repository } from "./core/repository";
import { RecoveryBoundary } from "./components/RecoveryBoundary";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon, type IconName } from "./components/Icon";
import {
  IconButton,
  Menu,
  Modal,
  TrafficLights,
  type MenuItem,
} from "./components/Controls";
import { addNote, seedNotes, useNotes, useStorageError } from "./lib/store";
import {
  useNoteFolders,
  useNotePreferences,
  noteTags,
  matchesSmartFolder,
  type NoteFolder,
} from "./lib/note-organization";
import { NoteBackupRestore } from "./modules/notes/NoteBackup";
import { AttachmentBrowser } from "./modules/notes/AttachmentBrowser";
import { FolderManager } from "./modules/notes/FolderManager";
import { filterNotes, noteSearchText } from "./lib/model";
import {
  retryPending,
  exportPendingDrafts,
  useDataStatus,
} from "./core/data-store";

import { MiniPlayer, useMusic } from "./modules/Music";
import type { ModuleId } from "./modules/OtherModules";
const VirtualDrive = lazy(() => import("./modules/VirtualDrive"));
const MusicWorkbench = lazy(() =>
  import("./modules/music/MusicWorkbench").then((m) => ({
    default: m.MusicWorkbench,
  })),
);
const NoteEditor = lazy(() =>
  import("./modules/notes/NoteEditor").then((m) => ({ default: m.NoteEditor })),
);
const NoteList = lazy(() =>
  import("./modules/notes/NoteList").then((m) => ({ default: m.NoteList })),
);
const MusicModule = lazy(() =>
  import("./modules/music/MusicLibrary").then((m) => ({
    default: m.MusicLibrary,
  })),
);
const MediaModule = lazy(() =>
  import("./modules/media/MediaModule").then((m) => ({
    default: m.MediaModule,
  })),
);
const CalendarModule = lazy(() =>
  import("./modules/calendar/CalendarModule").then((m) => ({
    default: m.CalendarModule,
  })),
);
const JournalModule = lazy(() =>
  import("./modules/journal/JournalModule").then((m) => ({
    default: m.JournalModule,
  })),
);
const ArcadeModule = lazy(() =>
  import("./modules/arcade/ArcadeModule").then((m) => ({
    default: m.ArcadeModule,
  })),
);
const ModuleLoading = () => (
  <p className="music-status" role="status">
    불러오는 중…
  </p>
);

const navItems: { id: ModuleId; icon: IconName }[] = [
  { id: "music", icon: "music" },
  { id: "media", icon: "photo" },
  { id: "notes", icon: "note" },
  { id: "calendar", icon: "calendar" },
  { id: "journal", icon: "chart" },
  { id: "arcade", icon: "game" },
];
export default function App() {
  const dataStatus = useDataStatus();
  const feedback = useAppFeedback(dataStatus.epoch);
  const notice = feedback.notice;
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const openFeedback = () => {
    feedback.markRead();
    setFeedbackOpen(true);
  };
  useEffect(() => setFeedbackOpen(false), [dataStatus.epoch]);
  const [playerHidden, setPlayerHidden] = useState(false);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const playerButton = useRef<HTMLButtonElement>(null);
  const showPlayer = () => {
    setPlayerHidden(false);
    setPlayerExpanded(false);
  };
  const [packEntries, setPackEntries] = useState(readMenu);
  useEffect(() => {
    const sync = (e: Event) =>
      setPackEntries((e as CustomEvent<MenuEntry[]>).detail);
    const storage = () => setPackEntries(readMenu());
    window.addEventListener("archive-pack-menu", sync);
    window.addEventListener("storage", storage);
    (window as any).archiveOpenHttps = (url: string) => openPackUrl(url);
    return () => {
      window.removeEventListener("archive-pack-menu", sync);
      window.removeEventListener("storage", storage);
    };
  }, []);
  const driveAvailable = packEntries.some((p) => p.id === "drive");

  const [layout, setLayout] = useState(readLayout);
  const appearance = useAppearance();
  const [start] = useState(() => {
    if (new URLSearchParams(location.search).has("note"))
      return {
        view: "library" as const,
        module: "notes" as ModuleId,
        packID: "packs",
      };
    const pref = readPreference("startup", "last");
    const saved =
      pref === "last" ? readPreference("navigation.lastSection", "home") : pref;
    const enabled =
      pref === "notes"
        ? navItems.map((m) => m.id)
        : visibleModules(navItems, layout).map((m) => m.id);
    return resolveStart<ModuleId>(saved, enabled, "notes", isDesktop, [
      "packs",
      ...packEntries.map((p) => p.id),
    ]);
  });
  const sectionNavigation = useSectionNavigation<ModuleId>(start);
  const {
    current,
    navigate: navigateSection,
    within: navigateInsideSection,
    reset: resetSection,
  } = sectionNavigation;
  const { view, packID } = current;
  const { show: setView } = sectionNavigation;
  function openPack(id: string) {
    setView("drive", id);
  }
  const activeSection = useRef(current.module);
  activeSection.current = current.module;
  const [collapsed, setCollapsed] = useState(
    () => readPreference("sidebar.collapsed", "0") === "1",
  );
  useEffect(() => {
    if (!detachedId) savePreference("sidebar.collapsed", collapsed ? "1" : "0");
  }, [collapsed]);
  const [navigationOpen, setNavigationOpen] = useState<
    Partial<Record<ModuleId, boolean>>
  >({});
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [unifiedOpen, setUnifiedOpen] = useState(false);
  const [searchTarget, setSearchTarget] = useState<
    SearchTarget & { kind: SearchHit["kind"] }
  >();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [attachmentBrowser, setAttachmentBrowser] = useState<string>();
  const [ipodPreview, setIpodPreview] = useState(false);
  const [workbench, setWorkbench] = useState(false);
  const [selected, setSelected] = useState<string>();
  const notes = useNotes();
  const noteFolders = useNoteFolders(),
    notePreferences = useNotePreferences();
  const [folderManager, setFolderManager] = useState<
    NoteFolder | null | undefined
  >(undefined);
  const allTags = useMemo(
    () =>
      [...new Set(notes.filter((n) => !n.deleted).flatMap(noteTags))].sort(),
    [notes],
  );
  const storageError = useStorageError();
  const [ipodLinked, setIpodLinked] = useState(false);
  const music = useMusic(notice, ipodPreview || ipodLinked);
  const playerVisible = !!music.current && !playerHidden;
  const [musicLibraryScope, setMusicLibraryScope] = useState("all");
  const [playlistRequest, setPlaylistRequest] = useState<PlaylistRequest>();
  const playlistRequestId = useRef(0);
  const consumePlaylistRequest = useCallback(
    (id: number) =>
      setPlaylistRequest((value) => (value?.id === id ? undefined : value)),
    [],
  );
  useEffect(() => {
    if (current.module !== "music") setPlaylistRequest(undefined);
  }, [current.module]);
  useEffect(() => {
    if (!isDesktop) return;
    let disposed = false,
      off: (() => void) | undefined;
    void listen<string>("arcade:ds-closing", (e) => notice(e.payload)).then(
      (fn) => {
        if (disposed) fn();
        else off = fn;
      },
    );
    return () => {
      disposed = true;
      off?.();
    };
  }, [notice]);

  const detachedId = new URLSearchParams(location.search).get("note");
  const power = usePower(
    music,
    !!detachedId,
    ipodLinked || ipodPreview || !dataStatus.ready,
    notice,
  );
  const handleMusicShortcut = useEffectEvent((event: KeyboardEvent) => {
    const dialog = document.querySelector("dialog[open]");
    if (
      dialog
        ? !dialog.classList.contains("music-now-playing")
        : view !== "library" || current.module !== "music"
    )
      return;
    if (
      event.defaultPrevented ||
      event.isComposing ||
      !event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.target instanceof Element &&
        event.target.closest(
          'textarea, select, input:not([type="range"]), [contenteditable], [role="textbox"]',
        ))
    )
      return;
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (horizontal && music.current) {
      event.preventDefault();
      const direction = event.key === "ArrowRight" ? 1 : -1;
      if (event.altKey) music.seekRelative(direction * 5);
      else if (!event.repeat) music.step(direction);
    } else if (!event.altKey && vertical && music.current) {
      event.preventDefault();
      music.adjustVolume(event.key === "ArrowUp" ? 0.05 : -0.05);
    } else if (
      !event.altKey &&
      event.code === "Space" &&
      (music.current || music.tracks.length > 0)
    ) {
      event.preventDefault();
      if (!event.repeat) music.toggle();
    }
  });
  useEffect(() => {
    if (detachedId || ipodPreview) return;
    const handleKey = (event: KeyboardEvent) => handleMusicShortcut(event);
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [detachedId, ipodPreview]);
  useEffect(() => {
    if (detachedId || ipodPreview || view === "manage") return;
    if (view === "library") savePreference("navigation.recent", current.module);
    savePreference(
      "navigation.lastSection",
      view === "library"
        ? current.module
        : view === "drive"
          ? "pack:" + packID
          : view,
    );
  }, [view, packID, current.module, detachedId, ipodPreview]);
  useEffect(() => {
    setSearchOpen(false);
    setQuery("");
    setUnifiedOpen(false);
  }, [view, current.module, packID]);
  useCalendarReminders(!detachedId && !ipodPreview && !power.sleeping, notice);
  const folders = useMemo(
    () =>
      [
        ...new Set(
          notes
            .filter((n) => !n.deleted && n.folder && !n.folderId)
            .map((n) => n.folder),
        ),
      ].sort(),
    [notes],
  );
  const searchableNotes = useMemo(
    () => notes.map((note) => ({ ...note, tags: noteTags(note) })),
    [notes],
  );
  const noteQuery = current.module === "notes" ? query : "";
  const hasNoteQuery = Boolean(noteQuery.trim());
  const noteIndex = useMemo(
    () =>
      hasNoteQuery
        ? searchableNotes.map((note) => ({
            id: note.id,
            text: noteSearchText(note),
          }))
        : [],
    [searchableNotes, hasNoteQuery],
  );
  const nativeNoteMatches = useNativeSearch(noteIndex, noteQuery);
  const visible = useMemo(() => {
    if (current.module !== "notes") return [];
    const rule = noteFolders.find((f) => current.filter === `smart:${f.id}`);
    return filterNotes(
      searchableNotes,
      current.filter.startsWith("smart:") ? "all" : current.filter,
      noteQuery,
      notePreferences,
      nativeNoteMatches,
    ).filter((n) => !rule || matchesSmartFolder(n, rule));
  }, [
    searchableNotes,
    current.module,
    current.filter,
    noteQuery,
    noteFolders,
    notePreferences,
    nativeNoteMatches,
  ]);
  const activeNote = notes.find((n) => n.id === (detachedId || selected));
  const navigate = useCallback(
    (module: ModuleId, filter?: string) => {
      setSearchTarget(undefined);
      setQuery("");
      navigateSection(module, filter);
    },
    [navigateSection],
  );
  const navigateWithin = useCallback(
    (
      module: ModuleId,
      filter: string,
      detail: string | null = null,
      page = 0,
      clearQuery = true,
    ) => {
      if (activeSection.current !== module) return;
      setSearchTarget(undefined);
      if (clearQuery) setQuery("");
      navigateInsideSection(module, filter, detail, page);
    },
    [navigateInsideSection],
  );
  const createPlaylist = useCallback(
    (kind: PlaylistCreation) => {
      if (current.module !== "music" || view !== "library")
        navigate("music", "recent");
      setPlaylistRequest({ kind, id: ++playlistRequestId.current });
    },
    [current.module, navigate, view],
  );
  function openSearchHit(hit: SearchHit) {
    setUnifiedOpen(false);
    navigate(hit.kind, "all");
    if (hit.kind === "notes") setSelected(hit.id);
    else
      setSearchTarget({
        kind: hit.kind,
        id: hit.id,
        date: hit.date,
        nonce: Date.now(),
      });
  }
  useEffect(() => {
    if (!isDesktop) return;
    let stop: (() => void) | undefined,
      active = true;
    void listen<string>("audio:conversion-closing", (e) =>
      notice(e.payload),
    ).then((f) => {
      if (active) stop = f;
      else f();
    });
    return () => {
      active = false;
      stop?.();
    };
  }, [notice]);
  const create = useCallback(() => {
    try {
      const previousFocus = document.activeElement;
      const id = addNote();
      setSelected(id);
      resetSection("notes");
      setQuery("");
      requestAnimationFrame(() => {
        if (
          document.activeElement === previousFocus ||
          document.activeElement === document.body
        )
          document.querySelector<HTMLInputElement>(".document-title")?.focus();
      });
    } catch (e) {
      notice((e as Error).message);
    }
  }, [notice, resetSection]);
  useEffect(() => {
    try {
      seedNotes();
    } catch (e) {
      notice((e as Error).message);
    }
  }, [notice]);
  useEffect(() => {
    if (
      current.module === "notes" &&
      !detachedId &&
      (!selected || !visible.some((n) => n.id === selected))
    )
      setSelected(visible[0]?.id);
  }, [visible, selected, detachedId, current.module]);
  function search() {
    if (
      view !== "library" ||
      !["notes", "music", "calendar", "journal"].includes(current.module)
    ) {
      setUnifiedOpen(true);
      return;
    }
    setSearchOpen(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  }
  function travel(move: () => void) {
    setQuery("");
    setSearchOpen(false);
    setSearchTarget(undefined);
    setUnifiedOpen(false);
    move();
  }
  useShellKeys({
    detached: !!detachedId,
    create,
    search,
    unified: () => setUnifiedOpen(true),
    settings: () => setSettingsPage("general"),
    cancel: () => {
      setSearchOpen(false);
      setQuery("");
      searchRef.current?.blur();
    },
    back: () => travel(sectionNavigation.back),
    forward: () => travel(sectionNavigation.forward),
  });
  const issues: AppIssue[] = [
    ...(storageError
      ? [
          {
            id: "storage",
            title: "변경사항을 저장하지 못했습니다",
            detail: storageError,
            actions: (
              <>
                <button className="secondary" onClick={exportPendingDrafts}>
                  미저장 초안 내보내기
                </button>
                <button
                  className="secondary"
                  onClick={() =>
                    void retryPending().catch((e) => notice(String(e)))
                  }
                >
                  저장 다시 시도
                </button>
              </>
            ),
          },
        ]
      : []),
    ...(music.saveError
      ? [
          {
            id: "playback-save",
            title: "재생 상태를 저장하지 못했습니다",
            detail: "음악 재생은 계속됩니다. " + String(music.saveError),
            actions: (
              <button
                className="secondary"
                disabled={music.retryingSave}
                onClick={() => void music.retryPlaybackSave()}
              >
                재생 상태 저장 다시 시도
              </button>
            ),
          },
        ]
      : []),
    ...(repository.session().syncPaused
      ? [
          {
            id: "sync-paused",
            title: "복원 후 동기화가 보류되어 있습니다",
            detail:
              "복원한 내용을 확인한 뒤 데이터 저장소에서 동기화를 다시 시작하세요.",
            actions: (
              <button
                className="secondary"
                onClick={() => setSettingsPage("data")}
              >
                데이터 저장소 열기
              </button>
            ),
          },
        ]
      : []),
  ];
  const settingsItems: MenuItem[] = [
    {
      label: playerVisible ? "음악 플레이어 숨기기" : "음악 플레이어 표시",
      icon: "music",
      action: () => {
        if (playerVisible) setPlayerHidden(true);
        else if (music.current) showPlayer();
        else navigate("music");
      },
    },
    { label: "최근 알림…", icon: "recent", action: openFeedback },
    {
      label: "설정…",
      icon: "gear",
      shortcut: "Ctrl+,",
      action: () => setSettingsPage("account"),
    },
    ...(current.module === "notes"
      ? [
          {
            label: "메모 보기 및 정렬…",
            action: () => setSettingsPage("notes"),
          },
          {
            label: "모든 첨부 파일 보기",
            action: () => setAttachmentBrowser(repository.session().epoch),
          },
          {
            label: "새 폴더 또는 스마트 폴더",
            action: () => setFolderManager(null),
          },
        ]
      : []),
    ...(current.module === "music"
      ? [
          {
            label: "음악 보관함 설정…",
            action: () => setSettingsPage("music"),
          },
          { label: "음악 파일 편집기", action: () => setWorkbench(true) },
          {
            label: "iPod 미니플레이어",
            action: () => {
              if (isDesktop) void openIpod().catch((e) => notice(String(e)));
              else setIpodPreview(true);
            },
          },
        ]
      : []),
    {
      label: "앱 정보",
      separator: true,
      action: () => setSettingsPage("general"),
    },
  ];
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (
        event as CustomEvent<string | { noteId: string; headingId?: string }>
      ).detail;
      const id = typeof detail === "string" ? detail : detail.noteId;
      if (notes.some((n) => n.id === id && !n.deleted)) {
        resetSection("notes");
        setQuery("");
        setSelected(id);
        if (typeof detail !== "string" && detail.headingId)
          setTimeout(
            () =>
              document
                .querySelector(
                  `[data-section-id="${CSS.escape(detail.headingId!)}"]`,
                )
                ?.scrollIntoView({ block: "center" }),
            100,
          );
      }
    };
    window.addEventListener("archive:open-note", open);
    return () => window.removeEventListener("archive:open-note", open);
  }, [notes, resetSection]);
  function openHomeItem(id: Destination) {
    switch (id) {
      case "packs":
        openPack("packs");
        break;
      case "drive":
        openPack(driveAvailable ? "drive" : "packs");
        break;
      case "share":
      case "manage":
        setView(id);
        break;
      case "new":
        create();
        break;
      case "search":
        setUnifiedOpen(true);
        break;
      case "settings":
        setSettingsPage("general");
        break;
      default:
        navigate(id);
    }
  }
  function recoverFeature() {
    setView("home");
    setUnifiedOpen(false);
    notice("기능을 여는 중 문제가 생겨 홈으로 돌아왔습니다.");
  }
  useEffect(() => {
    if (detachedId) return;
    const target = takeDestination();
    if (target) openHomeItem(target);
  }, []);
  const noteFilterTitles = new Map([
    ["favorites", "즐겨찾기"],
    ["pinned", "고정"],
    ["unfiled", "폴더 없음"],
    ["tasks", "체크리스트"],
    ["photos", "사진"],
    ["trash", "최근 삭제된 항목"],
  ]);
  const listTitle =
    noteFilterTitles.get(current.filter) ??
    (current.filter.startsWith("folder:")
      ? current.filter.slice(7)
      : current.filter.startsWith("tag:")
        ? `#${current.filter.slice(4)}`
        : (noteFolders.find(
            (f) =>
              current.filter === `smart:${f.id}` ||
              current.filter === `folder-id:${f.id}`,
          )?.title ?? "전체 메모"));
  return (
    <div
      className={`desktop-shell ${playerVisible && !detachedId ? (playerExpanded ? "has-player-expanded" : "has-player-compact") : ""} ${collapsed ? "sidebar-collapsed" : ""} ${detachedId ? "detached" : ""} ${searchOpen ? "search-expanded" : ""}`}
    >
      <div className="sidebar-material" />
      <header
        className="titlebar"
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget)
            void import("./lib/desktop").then((m) =>
              m.windowAction("maximize"),
            );
        }}
      >
        <div className="window-controls">
          <TrafficLights onNotice={notice} />
        </div>
        <div className="navigation-controls">
          <div className="history-controls glass">
            <IconButton
              icon="back"
              label="뒤로"
              disabled={!sectionNavigation.canBack}
              onClick={() => travel(sectionNavigation.back)}
            />
            <span />
            <IconButton
              icon="forward"
              label="앞으로"
              disabled={!sectionNavigation.canForward}
              onClick={() => travel(sectionNavigation.forward)}
            />
          </div>
          <IconButton
            icon="sidebar"
            label={collapsed ? "사이드바 펼치기" : "사이드바 접기"}
            active={collapsed}
            onClick={() => setCollapsed((v) => !v)}
            className="glass sidebar-toggle"
          />
        </div>
        <div className="global-controls">
          <div
            className={`global-search glass ${searchOpen ? "expanded" : ""}`}
          >
            <button
              className="icon-button"
              aria-label="검색"
              title="검색 (Ctrl+F) · 통합 검색 (Ctrl+Shift+F)"
              onClick={search}
            >
              <Icon name="search" />
            </button>
            <input
              ref={searchRef}
              aria-label={
                current.module === "music"
                  ? "음악 검색"
                  : current.module === "calendar"
                    ? "일정 검색"
                    : current.module === "journal"
                      ? "감상 기록 검색"
                      : "메모 검색"
              }
              placeholder={
                current.module === "music"
                  ? "음악 검색"
                  : current.module === "calendar"
                    ? "일정 검색"
                    : current.module === "journal"
                      ? "감상 기록 검색"
                      : "메모 검색"
              }
              value={query}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !detachedId) {
                  e.preventDefault();
                  setUnifiedOpen(true);
                }
              }}
              onChange={(e) => setQuery(e.target.value)}
              tabIndex={searchOpen ? 0 : -1}
              onBlur={() => {
                if (!query) setSearchOpen(false);
              }}
            />
            {query && (
              <IconButton
                icon="xmark"
                label="검색 지우기"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
              />
            )}
          </div>
          {!detachedId && music.current && (
            <button
              ref={playerButton}
              className="icon-button glass round-button"
              aria-label={
                playerVisible ? "음악 플레이어 숨기기" : "음악 플레이어 표시"
              }
              title={
                playerVisible ? "음악 플레이어 숨기기" : "음악 플레이어 표시"
              }
              aria-pressed={playerVisible}
              onClick={() => {
                if (playerVisible) setPlayerHidden(true);
                else showPlayer();
              }}
            >
              <Icon name="music" />
            </button>
          )}
          <button
            className="icon-button glass round-button feedback-toggle"
            aria-label={
              issues.length
                ? `최근 알림 · 확인 필요 ${issues.length}개`
                : "최근 알림"
            }
            title="최근 알림"
            onClick={openFeedback}
          >
            <Icon name={issues.length ? "warning" : "recent"} />
            {(feedback.unread || issues.length > 0) && (
              <span className="feedback-unread" />
            )}
          </button>
          <button
            className="icon-button glass round-button"
            aria-label="앱 설정 및 더보기"
            title="앱 설정 및 더보기"
            aria-haspopup="menu"
            aria-expanded={!!settings}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setSettings({ x: r.right - 235, y: r.bottom + 8 });
            }}
          >
            <Icon name="gear" />
          </button>
        </div>
      </header>
      {!detachedId && (
        <AppSidebar
          navigationOpen={navigationOpen}
          setNavigationOpen={setNavigationOpen}
          current={current}
          layout={layout}
          packEntries={packEntries}
          driveAvailable={driveAvailable}
          openPack={openPack}
          setView={setView}
          navigate={navigate}
          noteFolders={noteFolders}
          setFolderManager={setFolderManager}
          folders={folders}
          allTags={allTags}
          music={music}
          createPlaylist={createPlaylist}
          notice={notice}
        />
      )}
      <section className="content-column" aria-label="본문">
        <AppFeedback
          message={feedback.message}
          issues={issues}
          dismiss={feedback.dismiss}
          showHistory={openFeedback}
        />
        <div
          className={`workspace ${(view === "library" && current.module === "notes") || detachedId ? "notes-workspace" : ""}`}
        >
          <RecoveryBoundary
            key={view + current.module}
            scope={view === "library" ? moduleNames[current.module] : view}
            onFailure={
              detachedId || view === "home" ? undefined : recoverFeature
            }
          >
            <Suspense fallback={<ModuleLoading />}>
              {detachedId ? (
                <NoteEditor note={activeNote} notice={notice} />
              ) : view === "home" ? (
                <Home
                  desktop={isDesktop}
                  open={openHomeItem}
                  order={layout.order.filter(
                    (id) => id !== "drive" || driveAvailable,
                  )}
                  hidden={layout.hidden}
                />
              ) : view === "manage" ? (
                <ModulePanel
                  power={power}
                  layout={layout}
                  apply={setLayout}
                  close={() => setView("home")}
                />
              ) : view === "share" ? (
                <div className="transfer-page">
                  <LocalShare music={music} />
                </div>
              ) : view === "drive" ? (
                <VirtualDrive key={packID} entry={packID} />
              ) : current.module === "notes" ? (
                <>
                  <NoteList
                    key={JSON.stringify([
                      dataStatus.epoch,
                      current.filter,
                      query,
                    ])}
                    title={query ? `검색 결과` : listTitle}
                    notes={visible}
                    gallery={notePreferences.layout === "gallery"}
                    selected={selected}
                    onSelect={setSelected}
                    onCreate={create}
                    onTransferComplete={(id) => {
                      resetSection("notes");
                      setQuery("");
                      setSelected(id);
                    }}
                    notice={notice}
                  />
                  <NoteEditor note={activeNote} notice={notice} />
                </>
              ) : current.module === "music" ? (
                <MusicModule
                  onOpenMusicSettings={() => setSettingsPage("music")}
                  collectionId={musicLibraryScope}
                  setCollection={setMusicLibraryScope}
                  playlistRequest={playlistRequest}
                  onPlaylistRequestHandled={consumePlaylistRequest}
                  music={music}
                  query={query}
                  navigationView={
                    current.filter === "all" ? "recent" : current.filter
                  }
                  onNavigationView={(view) => navigateWithin("music", view)}
                  albumKey={current.detail}
                  onAlbumChange={(key) =>
                    navigateWithin(
                      "music",
                      current.filter,
                      key,
                      current.page,
                      false,
                    )
                  }
                  page={current.page}
                  onPageChange={(page) =>
                    navigateWithin("music", current.filter, null, page, false)
                  }
                  sidebarNavigation={
                    !collapsed && !!navigationOpen[current.module]
                  }
                  target={
                    searchTarget?.kind === "music" ? searchTarget : undefined
                  }
                />
              ) : current.module === "media" ? (
                <MediaModule
                  key={dataStatus.epoch}
                  query={query}
                  navigationFilter={current.filter}
                  onNavigationFilter={(value) => navigate("media", value)}
                  sidebarNavigation={
                    !collapsed && !!navigationOpen[current.module]
                  }
                  onManageEngines={() => setSettingsPage("downloads")}
                  notice={notice}
                  pauseMusic={() => {
                    if (music.playing) music.toggle();
                  }}
                />
              ) : current.module === "calendar" ? (
                <CalendarModule
                  key={dataStatus.epoch}
                  query={query}
                  target={
                    searchTarget?.kind === "calendar" ? searchTarget : undefined
                  }
                />
              ) : current.module === "journal" ? (
                <JournalModule
                  key={dataStatus.epoch}
                  navigationFilter={current.filter}
                  onNavigationFilter={(value) => navigate("journal", value)}
                  navigationDetail={current.detail}
                  onNavigationDetailChange={(id) =>
                    navigateWithin("journal", current.filter, id, 0, false)
                  }
                  query={query}
                  target={
                    searchTarget?.kind === "journal" ? searchTarget : undefined
                  }
                />
              ) : (
                <ArcadeModule key={repository.session().epoch} />
              )}
            </Suspense>
          </RecoveryBoundary>
        </div>
      </section>
      {!detachedId && playerVisible && (
        <footer className="playback-dock">
          <MiniPlayer
            music={music}
            compact={!playerExpanded}
            onToggleCompact={() => setPlayerExpanded((value) => !value)}
            onHide={() => {
              setPlayerHidden(true);
              playerButton.current?.focus();
            }}
            onOpenLibrary={() => {
              if (!music.current) {
                navigate("music");
                return;
              }
              setSearchTarget(undefined);
              setQuery("");
              setMusicLibraryScope("all");
              navigateSection("music", "albums", musicAlbumKey(music.current));
            }}
          />
        </footer>
      )}
      {!detachedId && (
        <IpodBridge
          music={music}
          notice={notice}
          active={ipodLinked}
          onConnection={setIpodLinked}
        />
      )}
      {workbench && (
        <Suspense fallback={<ModuleLoading />}>
          <MusicWorkbench music={music} onClose={() => setWorkbench(false)} />
        </Suspense>
      )}
      {ipodPreview && (
        <Modal
          title="iPod 화면 미니플레이어"
          className="ipod-preview-modal"
          onClose={() => setIpodPreview(false)}
        >
          <IpodScreen
            snapshot={ipodSnapshot(music, music.current?.artwork)}
            catalogue={ipodCatalogue(music)}
            onAction={(action, value) => {
              if (action === "show-main") setIpodPreview(false);
              else ipodControl(music, action, value);
            }}
            onClose={() => setIpodPreview(false)}
          />
        </Modal>
      )}
      {music.player}
      {settings && (
        <Menu
          {...settings}
          items={settingsItems}
          onClose={() => setSettings(null)}
        />
      )}
      {feedbackOpen && (
        <FeedbackHistory
          entries={feedback.entries}
          issues={issues}
          onClose={() => setFeedbackOpen(false)}
          onClear={feedback.clear}
        />
      )}
      <NoteBackupRestore key={dataStatus.epoch} notice={notice} />
      {settingsPage && (
        <AppSettings
          settingsPage={settingsPage}
          onClose={() => setSettingsPage(null)}
          music={music}
          musicLibraryScope={musicLibraryScope}
          setMusicLibraryScope={setMusicLibraryScope}
          epoch={dataStatus.epoch}
          notice={notice}
          onFolder={() => setFolderManager(null)}
          onAttachments={setAttachmentBrowser}
          {...appearance}
        />
      )}
      {dataStatus.ready && attachmentBrowser === dataStatus.epoch && (
        <AttachmentBrowser
          key={attachmentBrowser}
          onClose={() => setAttachmentBrowser(undefined)}
        />
      )}
      {folderManager !== undefined && (
        <FolderManager
          value={folderManager ?? undefined}
          folders={noteFolders}
          notice={notice}
          onClose={() => setFolderManager(undefined)}
        />
      )}
      <RecoveryBoundary
        key={String(unifiedOpen)}
        scope="검색"
        onFailure={recoverFeature}
      >
        {!detachedId && unifiedOpen && (
          <UnifiedSearch
            initialQuery={query}
            tracks={music.tracks}
            onOpen={openSearchHit}
            onClose={() => setUnifiedOpen(false)}
          />
        )}
      </RecoveryBoundary>
      <AppContextMenu
        scope={`${current.module}:${current.filter}:${current.detail ?? ""}:${settingsPage ?? ""}`}
        onSettings={detachedId ? undefined : () => setSettingsPage("account")}
        onError={notice}
      />
    </div>
  );
}
