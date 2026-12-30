import { type Dispatch, type SetStateAction, useMemo } from "react";
import { HomeIcon, titles as moduleNames } from "./modules/Home";
import { hasMusicDrag, readMusicDrag } from "./lib/music-drag";
import { SidebarCollections } from "./components/SidebarCollections";
import { IconButton } from "./components/Controls";
import { Icon } from "./components/Icon";
import {
  PlaylistAddButton,
  type PlaylistCreation,
} from "./modules/music/PlaylistAddButton";
import { isDesktop } from "./lib/desktop";
import type { MenuEntry } from "./modules/FeaturePacks";
import type { ModuleId } from "./modules/OtherModules";
import type { readLayout } from "./modules/ModulePanel";
import type { useMusic } from "./modules/Music";
import type { LocationState, View } from "./lib/history";
import type { NoteFolder } from "./lib/note-organization";

type Expanded = Partial<Record<ModuleId, boolean>>;
interface Props {
  navigationOpen: Expanded;
  setNavigationOpen: Dispatch<SetStateAction<Expanded>>;
  current: LocationState<ModuleId>;
  layout: ReturnType<typeof readLayout>;
  packEntries: MenuEntry[];
  driveAvailable: boolean;
  openPack: (id: string) => void;
  setView: (view: Exclude<View, "library">) => void;
  navigate: (id: ModuleId, filter?: string) => void;
  noteFolders: readonly NoteFolder[];
  setFolderManager: (folder: NoteFolder | null) => void;
  folders: string[];
  allTags: string[];
  music: ReturnType<typeof useMusic>;
  createPlaylist: (kind: PlaylistCreation) => void;
  notice: (message: string) => void;
}
export function AppSidebar({
  navigationOpen,
  setNavigationOpen,
  current,
  layout,
  packEntries,
  driveAvailable,
  openPack,
  setView,
  navigate,
  noteFolders,
  setFolderManager,
  folders,
  allTags,
  music,
  createPlaylist,
  notice,
}: Props) {
  const { view, packID } = current;
  const sidebarPlaylists = useMemo(
    () =>
      [...music.playlists].sort((a, b) =>
        a.data.name.localeCompare(b.data.name, "ko", {
          numeric: true,
          sensitivity: "base",
        }),
      ),
    [music.playlists],
  );
  return (
    <aside className="sidebar" aria-label="앱 탐색">
      <nav>
        <div className="navigation-module">
          <div className="nav-module-row">
            <button
              className={
                "nav-item " +
                (view === "home" || view === "manage" ? "module-selected" : "")
              }
              aria-current={view === "home" ? "page" : undefined}
              onClick={() => setView("home")}
            >
              <HomeIcon id="home" />
              <span>홈</span>
            </button>
          </div>
        </div>
        {isDesktop &&
          [
            { id: "packs", title: "팩 관리", icon: "＋" },
            ...packEntries.filter((p) => p.id !== "drive"),
          ].map((p) => (
            <div key={"pack:" + p.id} className="navigation-module">
              <div className="nav-module-row">
                <button
                  className={
                    "nav-item " +
                    (view === "drive" && packID === p.id
                      ? "module-selected"
                      : "")
                  }
                  aria-current={
                    view === "drive" && packID === p.id ? "page" : undefined
                  }
                  onClick={() => openPack(p.id)}
                >
                  {p.id === "packs" ? (
                    <Icon name="download" />
                  ) : (
                    <span className="pack-glyph" aria-hidden="true">
                      {p.icon}
                    </span>
                  )}
                  <span>{p.title}</span>
                </button>
              </div>
            </div>
          ))}

        <h2 className="sidebar-caption">보관함</h2>
        {layout.order
          .filter(
            (id) =>
              (id !== "drive" || driveAvailable) && !layout.hidden.includes(id),
          )
          .map((id) =>
            id === "drive" || id === "share" ? (
              <div key={id} className="navigation-module">
                <div className="nav-module-row">
                  <button
                    className={
                      "nav-item " +
                      (view === id && (id !== "drive" || packID === "drive")
                        ? "module-selected"
                        : "")
                    }
                    aria-current={
                      view === id && (id !== "drive" || packID === "drive")
                        ? "page"
                        : undefined
                    }
                    onClick={() =>
                      id === "drive" ? openPack(id) : setView(id)
                    }
                  >
                    <HomeIcon id={id} />
                    <span>{moduleNames[id]}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div key={id} className="navigation-module">
                <div className="nav-module-row">
                  <button
                    className={`nav-item ${view === "library" && current.module === id ? "module-selected" : ""}`}
                    onClick={() => {
                      if (view !== "library" || current.module !== id) {
                        navigate(id);
                        setNavigationOpen((v) => ({
                          ...v,
                          [id]: v[id] ?? true,
                        }));
                      }
                    }}
                    aria-current={
                      view === "library" && current.module === id
                        ? "page"
                        : undefined
                    }
                  >
                    <HomeIcon id={id} />
                    <span>{moduleNames[id]}</span>
                  </button>
                  {["notes", "music", "media", "journal"].includes(id) && (
                    <IconButton
                      icon={navigationOpen[id] ? "down" : "forward"}
                      label={`${moduleNames[id]} 하위 메뉴 ${navigationOpen[id] ? "접기" : "펼치기"}`}
                      expanded={!!navigationOpen[id]}
                      controls={`${id}-subnavigation`}
                      onClick={() =>
                        setNavigationOpen((v) => ({ ...v, [id]: !v[id] }))
                      }
                    />
                  )}
                </div>
                {id === "notes" && navigationOpen.notes && (
                  <SidebarCollections
                    id="notes-subnavigation"
                    label="메모 보관함"
                    selected={
                      view === "library" && current.module === "notes"
                        ? current.filter
                        : undefined
                    }
                    onSelect={(value) => navigate("notes", value)}
                    hasItemContextMenu={(value) =>
                      value.startsWith("folder-id:") ||
                      value.startsWith("smart:")
                    }
                    onItemContextMenu={(value) => {
                      const folder = noteFolders.find(
                        (f) =>
                          `${f.type === "smart" ? "smart" : "folder-id"}:${f.id}` ===
                          value,
                      );
                      if (folder) setFolderManager(folder);
                    }}
                    groups={[
                      {
                        title: "폴더",
                        action: (
                          <IconButton
                            icon="plus"
                            label="새 메모 폴더"
                            onClick={() => setFolderManager(null)}
                          />
                        ),
                        items: [
                          { id: "all", title: "모든 메모", icon: "note" },
                          {
                            id: "favorites",
                            title: "즐겨찾기",
                            icon: "star",
                          },
                          { id: "pinned", title: "고정", icon: "note" },
                          {
                            id: "unfiled",
                            title: "폴더 없음",
                            icon: "folder",
                          },
                          {
                            id: "tasks",
                            title: "체크리스트",
                            icon: "checklist",
                          },
                          { id: "photos", title: "사진", icon: "photo" },
                          ...noteFolders.map((folder) => ({
                            id: `${folder.type === "smart" ? "smart" : "folder-id"}:${folder.id}`,
                            title: folder.title,
                            icon:
                              folder.type === "smart"
                                ? ("gear" as const)
                                : ("folder" as const),
                            nested: !!folder.parentId,
                          })),
                          ...folders.map((name) => ({
                            id: `folder:${name}`,
                            title: noteFolders.some(
                              (folder) => folder.title === name,
                            )
                              ? `${name} · 이전`
                              : name,
                            icon: "folder" as const,
                          })),
                          {
                            id: "trash",
                            title: "최근 삭제된 항목",
                            icon: "trash",
                          },
                        ],
                      },
                      ...(allTags.length
                        ? [
                            {
                              title: "태그",
                              items: allTags.map((tag) => ({
                                id: `tag:${tag}`,
                                title: tag,
                                icon: "tag" as const,
                              })),
                            },
                          ]
                        : []),
                    ]}
                  />
                )}
                {navigationOpen[id] &&
                  id !== "notes" &&
                  ["music", "media", "journal"].includes(id) && (
                    <SidebarCollections
                      id={`${id}-subnavigation`}
                      label={`${moduleNames[id]} 보관함`}
                      selected={
                        view === "library" && current.module === id
                          ? id === "music" && current.filter === "all"
                            ? "recent"
                            : current.filter
                          : undefined
                      }
                      onSelect={(value) => navigate(id, value)}
                      canDropItem={
                        id === "music"
                          ? (playlistId, data) =>
                              music.ready &&
                              !music.importing &&
                              !music.libraryBusy &&
                              hasMusicDrag(data) &&
                              music.playlists.some(
                                (p) => p.id === playlistId && !p.data.smart,
                              )
                          : undefined
                      }
                      onItemDrop={
                        id === "music"
                          ? (playlistId, data) => {
                              const payload = readMusicDrag(data);
                              const playlist = music.playlists.find(
                                (p) => p.id === playlistId && !p.data.smart,
                              );
                              if (!payload || !playlist) return;
                              const live = new Set(
                                music.tracks.map((track) => track.id),
                              );
                              if (
                                !payload.ids.every((trackId) =>
                                  live.has(trackId),
                                )
                              ) {
                                notice(
                                  "보관함이 변경되었습니다. 곡을 다시 선택하세요.",
                                );
                                return;
                              }
                              const existing = new Set(playlist.data.trackIds);
                              const ids = [
                                ...playlist.data.trackIds,
                                ...[...new Set(payload.ids)].filter(
                                  (trackId) => !existing.has(trackId),
                                ),
                              ];
                              if (
                                ids.length === playlist.data.trackIds.length
                              ) {
                                notice("이미 플레이리스트에 있는 곡입니다.");
                                return;
                              }
                              void music
                                .savePlaylist(
                                  {
                                    ...playlist.data,
                                    trackIds: ids,
                                    updatedAt: new Date().toISOString(),
                                  },
                                  playlist.revision,
                                )
                                .then((saved) => {
                                  if (saved)
                                    notice("플레이리스트에 추가했습니다.");
                                });
                            }
                          : undefined
                      }
                      groups={
                        id === "music"
                          ? [
                              {
                                title: "보관함",
                                items: [
                                  {
                                    id: "recent",
                                    title: "최근 추가된 항목",
                                    icon: "recent",
                                  },
                                  {
                                    id: "albums",
                                    title: "앨범",
                                    icon: "albums",
                                  },
                                  {
                                    id: "songs",
                                    title: "노래",
                                    icon: "music",
                                  },
                                  {
                                    id: "artists",
                                    title: "아티스트",
                                    icon: "music",
                                  },
                                  {
                                    id: "genres",
                                    title: "장르",
                                    icon: "music",
                                  },
                                  {
                                    id: "listening",
                                    title: "최근 들은 곡",
                                    icon: "music",
                                  },
                                  {
                                    id: "most-played",
                                    title: "많이 들은 곡",
                                    icon: "music",
                                  },
                                ],
                              },
                              {
                                title: "플레이리스트",
                                action: (
                                  <PlaylistAddButton
                                    disabled={!music.ready}
                                    onCreate={createPlaylist}
                                  />
                                ),
                                items: [
                                  {
                                    id: "favorites",
                                    title: "즐겨찾는 노래",
                                    icon: "star",
                                  },
                                  ...sidebarPlaylists.map((r) => ({
                                    id: r.id,
                                    title: r.data.name,
                                    icon: r.data.smart
                                      ? ("gear" as const)
                                      : ("playlist" as const),
                                  })),
                                ],
                              },
                            ]
                          : id === "media"
                            ? [
                                {
                                  title: "보관함",
                                  items: [
                                    {
                                      id: "all",
                                      title: "모든 사진 및 동영상",
                                      icon: "photos",
                                    },
                                  ],
                                },
                                {
                                  title: "미디어 유형",
                                  items: [
                                    {
                                      id: "photo",
                                      title: "사진",
                                      icon: "photo",
                                    },
                                    {
                                      id: "video",
                                      title: "동영상",
                                      icon: "video",
                                    },
                                  ],
                                },
                                {
                                  title: "기타",
                                  items: [
                                    {
                                      id: "missing",
                                      title: "누락된 파일",
                                      icon: "warning",
                                    },
                                  ],
                                },
                              ]
                            : [
                                {
                                  title: "보관함",
                                  items: [
                                    {
                                      id: "all",
                                      title: "모든 기록",
                                      icon: "note",
                                    },
                                    {
                                      id: "favorites",
                                      title: "즐겨찾기",
                                      icon: "star",
                                    },
                                  ],
                                },
                              ]
                      }
                    />
                  )}
              </div>
            ),
          )}
      </nav>
    </aside>
  );
}
