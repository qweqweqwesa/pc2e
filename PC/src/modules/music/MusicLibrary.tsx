import { useSongWidths } from "./SongHeader";
import {albumFocusIndex} from "../../lib/library-controls";
import { MusicImportBar } from "./MusicImportBar";
import { MusicMaintenanceStatus } from "./MusicMaintenancePanel";
import { MoreResults } from "../../components/MoreResults";
import { MusicSelectionSurface } from "./MusicSelectionSurface";
import {
  hasMusicDrag,
  readMusicDrag,
  writeMusicDrag,
} from "../../lib/music-drag";
import { PlaylistAddButton, type PlaylistRequest } from "./PlaylistAddButton";
import { PlaylistImportDialog } from "./PlaylistImport";
import { usePlaylistImport } from "./usePlaylistImport";
import { OfflineDialog } from "./OfflineDialog";
import { WindowedList } from "../../components/WindowedList";
import { useMusicCollections } from "../../core/music-collections";
import { playlistJson, downloadText } from "../../lib/playlist-transfer";
import { invoke } from "@tauri-apps/api/core";
import { repository } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import {
  browseMusicTracks,
  type MusicBrowseSort,
  groupMusicAlbums,
  sortMusicAlbums,
  compareMusicText,
  musicLabel,
  matchesMusicTrack,
  normalizeMusicSearch,
  timeLabel,
  trackTitle,
} from "../../lib/music-library";
import { SmartPlaylistEditor } from "./SmartPlaylistEditor";
import { smartTracks } from "../../lib/smart-playlist";
import "./smart-playlist.css";
import type { SearchTarget } from "../../lib/unified-search";
import { TrackEditor, RemoveTrackDialog } from "./TrackEditor";
import { Fragment, useCallback, useRef, useState, useEffect, useMemo } from "react";
import { Icon } from "../../components/Icon";
import { Empty, IconButton, Modal, Menu } from "../../components/Controls";
import type { MusicState, Track } from "../Music";
import type { Playlist } from "./useMusic";
import { moveEntry } from "../../lib/music-queue";
export function MusicLibrary({
  music: allMusic,
  query = "",
  target,
  navigationView,
  onNavigationView,
  albumKey,
  onAlbumChange,
  page,
  onPageChange,
  sidebarNavigation = false,
  collectionId = "all",
  playlistRequest,
  onPlaylistRequestHandled,
  onOpenMusicSettings,
  setCollection,
}: {
  onOpenMusicSettings: () => void;
  setCollection?: (id:string)=>void;
  playlistRequest?: PlaylistRequest;
  onPlaylistRequestHandled?: (id: number) => void;
  collectionId?: string;
  albumKey?: string | null;
  onAlbumChange?: (key: string | null) => void;
  page?: number;
  onPageChange?: (page: number) => void;
  navigationView?: string;
  onNavigationView?: (view: string) => void;
  sidebarNavigation?: boolean;
  music: MusicState;
  query?: string;
  target?: SearchTarget;
}) {
  const collections = useMusicCollections();
  const collection =
    collectionId === "all" ||
    collections.collections.some((c) => c.id === collectionId)
      ? collectionId
      : "all";
  const [localPage, setLocalPage] = useState(0);
  const [albumLimit, setAlbumLimit] = useState(80);
  useEffect(() => setAlbumLimit(80), [query, collection, navigationView]);
  const setAlbumPage = (value: number) => {
    if (onPageChange) onPageChange(value);
    else {
      setLocalPage(value);
      setLocalAlbum(null);
    }
  };
  const previousCollection = useRef(collection);
  useEffect(() => {
    if (previousCollection.current !== collection) {
      previousCollection.current = collection;
      if (!albumKey) setAlbumPage(0);
      setLocalAlbum(null);
      setSelected(new Set());
    }
  }, [collection]);
  const libraryTracks = useMemo(
    () =>
      collection === "all"
        ? allMusic.tracks
        : allMusic.tracks.filter((t) => (t.libraryId ?? "main") === collection),
    [allMusic.tracks, collection],
  );
  const music = { ...allMusic, tracks: libraryTracks };
  const folderConnections = useMemo(
    () => new Map(collections.folders.map((f) => [f.id, f.connected])),
    [collections.folders],
  );
  const [offline, setOffline] = useState(false);
  const [revealError, setRevealError] = useState("");
  const [smartEditor, setSmartEditor] = useState<
    { data: Playlist; revision: number } | null | undefined
  >(undefined);
  const [editing, setEditing] = useState<Track[] | null>(null),
    [removing, setRemoving] = useState<Track | null>(null),
    [selected, setSelected] = useState<Set<string>>(new Set());
  const [localView, setLocalView] = useState("recent");
  const view = navigationView ?? localView;
  const [artistFilter, setArtistFilter] = useState(""),
    [genreFilter, setGenreFilter] = useState("");
  const [sorts, setSorts] = useState<{
    albums: MusicBrowseSort;
    songs: MusicBrowseSort;
    songsDescending?: boolean;
  }>(() => {
    try {
      const value = JSON.parse(
        localStorage.getItem("archive.music.browse-sort.v1") ?? "{}",
      );
      return {
        albums: ["recent", "title", "artist"].includes(value.albums)
          ? value.albums
          : "recent",
        songs: ["recent", "title", "artist", "album", "duration"].includes(value.songs)
          ? value.songs
          : "recent",
        songsDescending: value.songsDescending === true && value.songs !== "recent",
      };
    } catch {
      return { albums: "recent", songs: "recent" };
    }
  });
  const songView = [
    "songs",
    "favorites",
    "listening",
    "most-played",
    "artists",
    "genres",
  ].includes(view);
  const sort = sorts[songView ? "songs" : "albums"];
  const descending = songView && sorts.songsDescending === true;
  function changeSort(value: MusicBrowseSort, reverse = false) {
    const next = songView
      ? { ...sorts, songs: value, songsDescending: reverse }
      : { ...sorts, albums: value };
    setSorts(next);
    try { localStorage.setItem("archive.music.browse-sort.v1", JSON.stringify(next)); } catch {}
  }
  const artists = useMemo(
    () =>
      view === "artists" ? [
        ...new Set(music.tracks.map((t) => t.artist || "알 수 없는 아티스트")),
      ].sort(compareMusicText) : [],
    [music.tracks, view],
  );
  const genres = useMemo(
    () =>
      view === "genres"
        ? [...new Set(music.tracks.map((t) => t.genre || "장르 없음"))].sort(compareMusicText)
        : [],
    [music.tracks, view],
  );
  const [localAlbum, setLocalAlbum] = useState<string | null>(null);
  const album = albumKey === undefined ? localAlbum : albumKey;
  const setAlbum = (key: string | null) =>
    onAlbumChange ? onAlbumChange(key) : setLocalAlbum(key);
  const setView = (next: string) => {
    setLocalAlbum(null);
    setLocalPage(0);
    if (onNavigationView) onNavigationView(next);
    else setLocalView(next);
  };
  const playlistImport = usePlaylistImport(allMusic.tracks, allMusic.savePlaylist, setView);
  const [selectionMode, setSelectionMode] = useState(false);
  const selectionAnchor = useRef<string | null>(null);
  const albumSelectionAnchor = useRef<string | null>(null);
  const anchorView = useRef(view);
  const [keyboardFocus, setKeyboardFocus] = useState<{ index: number }>();
  useEffect(() => {
    setSelected(new Set());
    setSelectionMode(false);
    selectionAnchor.current = null;
    albumSelectionAnchor.current =
      album ??
      (anchorView.current === view ? albumSelectionAnchor.current : null);
    anchorView.current = view;
    setKeyboardFocus(undefined);
  }, [view, album, artistFilter, genreFilter, sort, descending]);
  const [dialog, setDialog] = useState<{ id?: string; name: string } | null>(
      null,
    ),
    [busy, setBusy] = useState(false);
  const handledRequest = useRef(0);
  useEffect(() => {
    if (
      !playlistRequest ||
      !music.ready ||
      handledRequest.current === playlistRequest.id
    )
      return;
    handledRequest.current = playlistRequest.id;
    if (playlistRequest.kind === "smart") setSmartEditor(null);
    else setDialog({ name: "" });
    onPlaylistRequestHandled?.(playlistRequest.id);
  }, [playlistRequest, music.ready, onPlaylistRequestHandled]);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    tracks: Track[];
    album?: boolean;
  } | null>(null);
  function showAlbumMenu(x: number, y: number, tracks: Track[], detail = false) {
    const targets = !detail && tracks.every((track) => selected.has(track.id))
      ? albums.flatMap((album) => album.tracks.filter((track) => selected.has(track.id)))
      : tracks;
    setSelected(new Set(targets.map((track) => track.id)));
    setMenu({ x, y, tracks: targets, album: detail });
  }
  const [dropBoundary, setDropBoundary] = useState<number | null>(null);
  const selectedPlaylist = music.playlists.find((r) => r.id === view);
  const tracksById = useMemo(
    () => new Map(music.tracks.map((track) => [track.id, track])),
    [music.tracks],
  );
  const searchConsumed = useRef(0);
  useEffect(() => {
    if (!target || searchConsumed.current === target.nonce) return;
    const track = tracksById.get(target.id);
    if (!track) return;
    searchConsumed.current = target.nonce;
    setView("songs");
    setSelected(new Set([track.id]));
    setEditing([track]);
  }, [target, tracksById]);
  const needle = normalizeMusicSearch(query);
  const matches = useCallback((track: Track) => matchesMusicTrack(track, needle), [needle]);
  const albumView = !selectedPlaylist && !songView;
  const groupedAlbums = useMemo(
    () => albumView ? groupMusicAlbums(music.tracks) : [],
    [albumView, music.tracks],
  );
  const sortedAlbums = useMemo(() => sortMusicAlbums(groupedAlbums, sort), [groupedAlbums, sort]);
  const albums = useMemo(
    () => needle ? sortedAlbums.filter(item => item.tracks.some(matches)) : sortedAlbums,
    [sortedAlbums, needle, matches],
  );
  const previousNeedle = useRef(needle);
  useEffect(() => {
    if (previousNeedle.current !== needle) {
      previousNeedle.current = needle;
      if (needle || !albumKey) setAlbumPage(0);
      setLocalAlbum(null);
      setSelected(new Set());
      selectionAnchor.current = null;
      albumSelectionAnchor.current = null;
      setKeyboardFocus(undefined);
    }
  }, [needle]);
  const pageCount = Math.max(1, Math.ceil(albums.length / 80));
  const albumPage = Math.min(pageCount - 1, Math.max(0, page ?? localPage));
  const naturalEnd = Math.max(albumLimit, (albumPage + 1) * 80);
  const targetAlbumIndex = albums.findIndex((item) => item.key === album);
  const [albumWindowStart, setAlbumWindowStart] = useState<number | null>(null);
  const savedStart = Math.min(albumWindowStart ?? 0, Math.floor(Math.max(0, albums.length - 1) / 80) * 80);
  const targetOutsideWindow = targetAlbumIndex >= 0 &&
    (targetAlbumIndex < savedStart || targetAlbumIndex >= savedStart + naturalEnd);
  const targetStart = targetOutsideWindow ? Math.floor(targetAlbumIndex / 80) * 80 : null;
  const windowStart = targetStart ?? savedStart;
  const pageAlbums = albums.slice(windowStart, windowStart + naturalEnd);
  useEffect(() => {setAlbumWindowStart(null);}, [query, sort, collection, view]);
  useEffect(() => {
    if (targetStart !== null) setAlbumWindowStart(targetStart);
  }, [targetStart, query, sort, collection, view]);
  const grid = useRef<HTMLDivElement>(null);
  const expandedAlbum = useRef<HTMLElement>(null);
  const closeAlbumFocus = useRef<string | null>(null);
  const [columns, setColumns] = useState(1);
  const albumGridVisible = music.ready && albumView;
  useEffect(() => {
    const element = grid.current;
    if (!element || !albumGridVisible) return;
    const measure = () => {
      const count = getComputedStyle(element)
        .gridTemplateColumns.split(/\s+/)
        .filter(Boolean).length;
      setColumns(Math.max(1, count));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [albumGridVisible, !!music.tracks.length]);
  const selectedAlbum = albums.find((a) => a.key === album);
  const selectedAlbumKey = selectedAlbum?.key;
  useEffect(() => {
    if (selectedAlbumKey) {
      expandedAlbum.current?.scrollIntoView({ block: "start", inline: "nearest" });
      return;
    }
    const closing = closeAlbumFocus.current;
    closeAlbumFocus.current = null;
    if (!closing) return;
    const tiles = grid.current?.querySelectorAll<HTMLButtonElement>(".music-album-tile");
    const tile = tiles && [...tiles].find((button) => button.dataset.selectKey === closing);
    tile?.focus();
  }, [selectedAlbumKey]);
  const albumHasMultipleDiscs = useMemo(
    () => new Set(selectedAlbum?.tracks.map((track) => track.disc ?? 1)).size > 1,
    [selectedAlbum],
  );
  const showTrackArtist = !selectedAlbum || selectedAlbum.tracks.some(
    (track) => musicLabel(track.artist) && musicLabel(track.artist) !== musicLabel(selectedAlbum.artist),
  );
  const openedIndex = pageAlbums.findIndex((item) => item.key === album);
  const expansionIndex =
    openedIndex < 0
      ? -1
      : Math.min(
          pageAlbums.length - 1,
          (Math.floor(openedIndex / columns) + 1) * columns - 1,
        );
  const smartRule = selectedPlaylist?.data.smart;
  const smartStats = smartRule ? music.playStats : undefined;
  const relativeDateRule = Array.isArray(smartRule?.rules) && smartRule.rules.some(rule => rule.field === "addedDays");
  const [clock, setClock] = useState(0);
  useEffect(() => {
    if (!relativeDateRule) return;
    const timer = setInterval(() => setClock(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [relativeDateRule]);
  const smartMembers = useMemo(
    () => smartRule ? smartTracks(music.tracks, smartRule, smartStats) : [],
    [music.tracks, smartRule, smartStats, clock],
  );
  const browseStats = view === "listening" || view === "most-played" ? allMusic.playStats : undefined;
  const browsedTracks = useMemo(
    () => songView && !selectedPlaylist
      ? browseMusicTracks(
        libraryTracks,
        view,
        browseStats ?? {},
        artistFilter,
        genreFilter,
        sort,
        descending,
      ) : [],
    [libraryTracks, view, songView, selectedPlaylist, browseStats, artistFilter, genreFilter, sort, descending],
  );
  const playlistRows = useMemo(
    () => selectedPlaylist && !selectedPlaylist.data.smart
      ? selectedPlaylist.data.trackIds.flatMap((id, index) => {
        const track = tracksById.get(id);
        return track ? [{ track, index }] : [];
      })
      : smartMembers.map((track, index) => ({ track, index })),
    [selectedPlaylist, smartMembers, tracksById],
  );
  const playlistTracks = useMemo(() => playlistRows.map(({ track }) => track), [playlistRows]);
  const visible = selectedPlaylist ? playlistTracks : selectedAlbum?.tracks ?? browsedTracks;
  async function updatePlaylist(trackIds: string[]) {
    if (selectedPlaylist)
      await music.savePlaylist(
        {
          ...selectedPlaylist.data,
          trackIds,
          updatedAt: new Date().toISOString(),
        },
        selectedPlaylist.revision,
      );
  }
  function reorder(from: number, to: number) {
    if (
      !selectedPlaylist ||
      selectedPlaylist.data.smart ||
      needle ||
      busy ||
      collection !== "all"
    )
      return;
    const ids = selectedPlaylist.data.trackIds;
    if (from < 0 || to < 0 || from >= ids.length || to >= ids.length) return;
    setBusy(true);
    void updatePlaylist(
      moveEntry(
        ids.map((trackId, i) => ({ id: String(i), trackId })),
        from,
        to,
      ).map((e) => e.trackId),
    ).finally(() => setBusy(false));
  }
  const visibleRows = useMemo(
    () =>
      (selectedPlaylist ? playlistRows : visible.map((track, index) => ({ track, index })))
        .filter(({ track }) => !!selectedAlbum || !needle || matches(track)),
    [visible, needle, matches, selectedAlbum?.key, selectedPlaylist, playlistRows],
  );
  const trackSelectionItems = useMemo(() => visibleRows.map(({ track, index }) => ({
    key: track.id + "-" + index, ids: [track.id],
  })), [visibleRows]);
  const displayedTracks = useMemo(() => visibleRows.map(({ track }) => track), [visibleRows]);
  const currentTrackId = music.current?.id;
  const currentTrackCount = useMemo(
    () => displayedTracks.reduce((count, track) => count + Number(track.id === currentTrackId), 0),
    [displayedTracks, currentTrackId],
  );
  const usesDisplayedOrder = currentTrackCount > 1 &&
    music.queue.length === displayedTracks.length &&
    music.queue.every((entry, index) => entry.trackId === displayedTracks[index].id);
  function showTrackMenu(x: number, y: number, track: Track) {
    const targets = selected.has(track.id)
      ? displayedTracks.filter((item) => selected.has(item.id))
      : [track];
    if (!selected.has(track.id)) setSelected(new Set([track.id]));
    setMenu({ x, y, tracks: targets });
  }
  const albumSelectionItems = useMemo(() => albums.map(item => ({
    key: item.key, ids: item.tracks.map(track => track.id),
  })), [albums]);
  const widths = useSongWidths();
  const hasSongColumns = view === "songs" && !selectedPlaylist;
  const songColumns: { sort: MusicBrowseSort; label: string; className: string }[] = [
    { sort: "title", label: "제목", className: "song-title-column" },
    { sort: "artist", label: "아티스트", className: "song-artist-column" },
    { sort: "album", label: "앨범", className: "library-track-album" },
    { sort: "duration", label: "시간", className: "library-track-duration" },
  ];
  const trackRows = (playlist = false) => (
    <MusicSelectionSurface
      items={trackSelectionItems}
      selected={selected}
      setSelected={setSelected}
      layout="rows"
    >
      {hasSongColumns && (
        <div className="song-column-scrollbar"><div className="track-row song-column-heading" role="group" aria-label="노래 정렬">
          {selectionMode && <span className="song-column-checkbox" aria-hidden="true" />}
          <div className="track-play song-columns">
            <span aria-hidden="true" />
            {songColumns.map((column,index) => (
              <div key={column.sort} className={"song-caption " + column.className}>
              <button className={column.className} aria-pressed={sort === column.sort}
                aria-label={sort === column.sort ? `${column.label}, ${descending ? "내림차순" : "오름차순"}` : column.label}
                onClick={() => changeSort(column.sort, sort === column.sort && !descending)}>
                {column.label}{sort === column.sort && <span aria-hidden="true">{descending ? " ↓" : " ↑"}</span>}
              </button>
              {index < 2 && widths.divider(index,column.label)}
              </div>
            ))}
          </div>
          <span className="song-column-action" aria-hidden="true" />
          <span className="song-column-action" aria-hidden="true" />
        </div></div>
      )}
      <WindowedList
        key={JSON.stringify([view, album, collection, needle, sort, descending, artistFilter, genreFilter])}
        focusRequest={keyboardFocus}
        className="track-list"
        items={visibleRows}
        render={({ track, index }, rowIndex) => {
          const title = trackTitle(track);
          const isCurrent = music.current?.id === track.id &&
            (currentTrackCount === 1 || (usesDisplayedOrder && rowIndex === music.index));
          const rowKey = trackSelectionItems[rowIndex].key;
          const previousPlaylistIndex = visibleRows[rowIndex - 1]?.index;
          const nextPlaylistIndex = visibleRows[rowIndex + 1]?.index;
          const artist = musicLabel(track.artist);
          const albumName = musicLabel(track.album);
          const duration = typeof track.duration === "number" && Number.isFinite(track.duration) && track.duration > 0
            ? timeLabel(track.duration)
            : "";
          const fileStatus = track.offlineFile
            ? "PC에 보관됨"
            : track.externalFile && folderConnections.get(track.externalFile.folderId) === false
              ? "폴더 연결 필요"
              : "";
          const subtitle = [!hasSongColumns && showTrackArtist && artist, fileStatus].filter(Boolean).join(" · ");
          const narrowSubtitle = [showTrackArtist && artist, !selectedAlbum && albumName !== artist && albumName, fileStatus]
            .filter(Boolean).join(" · ");
          return (
            <div
              key={rowKey}
              data-stripe={rowIndex % 2 ? "odd" : "even"}
              className={`track-row ${selected.has(track.id) ? "selected" : ""}`}
              data-current-track={isCurrent || undefined}
              tabIndex={0}
              data-select-key={rowKey}
              data-row-index={rowIndex}
              aria-label={[title, artist, !selectedAlbum && albumName, duration, fileStatus, selected.has(track.id) && "선택됨", isCurrent && "현재 재생 항목"].filter(Boolean).join(" · ")}
              onClick={(e) => {
                if (
                  (e.target as HTMLElement).closest("button,input,a") ||
                  e.detail > 1
                )
                  return;
                if (e.shiftKey) {
                  const start = selectionAnchor.current
                    ? trackSelectionItems.findIndex((item) => item.key === selectionAnchor.current)
                    : visibleRows.findIndex((row) => selected.has(row.track.id));
                  if (start >= 0) {
                    selectionAnchor.current = trackSelectionItems[start].key;
                    const range = visibleRows
                      .slice(Math.min(start, rowIndex), Math.max(start, rowIndex) + 1)
                      .map(({ track: item }) => item.id);
                    setSelected((previous) =>
                      e.altKey
                        ? new Set(
                            [...previous].filter((id) => !range.includes(id)),
                          )
                        : new Set(
                            e.ctrlKey || e.metaKey
                              ? [...previous, ...range]
                              : range,
                          ),
                    );
                    return;
                  }
                }
                selectionAnchor.current = rowKey;
                setSelected((previous) => {
                  if (e.altKey) {
                    const next = new Set(previous);
                    next.delete(track.id);
                    return next;
                  }
                  if (!e.ctrlKey && !e.metaKey && !selectionMode)
                    return new Set([track.id]);
                  const next = new Set(previous);
                  if (next.has(track.id)) next.delete(track.id);
                  else next.add(track.id);
                  return next;
                });
              }}
              onDoubleClick={(e) => {
                if (
                  !selectionMode &&
                  !e.shiftKey &&
                  !e.altKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !(e.target as HTMLElement).closest("button,input,a")
                )
                  music.playTracks(displayedTracks, rowIndex);
              }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (
                  e.key === "ContextMenu" ||
                  (e.shiftKey && e.key === "F10")
                ) {
                  e.preventDefault();
                  const bounds = e.currentTarget.getBoundingClientRect();
                  showTrackMenu(bounds.left, bounds.bottom, track);
                  return;
                }
                if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
                  e.preventDefault();
                  const nextIndex =
                    e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? visibleRows.length - 1
                        : Math.max(
                            0,
                            Math.min(
                              visibleRows.length - 1,
                              rowIndex + (e.key === "ArrowUp" ? -1 : 1),
                            ),
                          );
                  const nextTrack = visibleRows[nextIndex]?.track;
                  if (!nextTrack) return;
                  const existingAnchor = trackSelectionItems.findIndex(
                    (item) => item.key === selectionAnchor.current,
                  );
                  const anchor = existingAnchor < 0 ? rowIndex : existingAnchor;
                  if (existingAnchor < 0) selectionAnchor.current = rowKey;
                  const ids = e.shiftKey
                    ? visibleRows
                        .slice(
                          Math.min(anchor, nextIndex),
                          Math.max(anchor, nextIndex) + 1,
                        )
                        .map((row) => row.track.id)
                    : [nextTrack.id];
                  setSelected((previous) =>
                    e.altKey
                      ? new Set([...previous].filter((id) => !ids.includes(id)))
                      : new Set(
                          e.ctrlKey || e.metaKey ? [...previous, ...ids] : ids,
                        ),
                  );
                  if (!e.shiftKey) selectionAnchor.current = trackSelectionItems[nextIndex].key;
                  setKeyboardFocus({ index: nextIndex });
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (!selectionMode) music.playTracks(displayedTracks, rowIndex);
                }
                if (e.key === " ") {
                  e.preventDefault();
                  selectionAnchor.current = rowKey;
                  setSelected((previous) => {
                    const next = new Set(previous);
                    if (next.has(track.id)) next.delete(track.id);
                    else next.add(track.id);
                    return next;
                  });
                }
              }}
              draggable={!music.importing && !music.libraryBusy && !busy}
              data-drop-edge={
                dropBoundary === index
                  ? "before"
                  : dropBoundary === index + 1 && rowIndex === visibleRows.length - 1
                    ? "after"
                    : undefined
              }
              onDragStart={(e) => {
                if ((e.target as HTMLElement).closest("input,button")) {
                  e.preventDefault();
                  return;
                }
                const rows = selected.has(track.id)
                  ? visibleRows.filter((row) => selected.has(row.track.id))
                  : [{ track, index }];
                if (
                  !writeMusicDrag(
                    e.dataTransfer,
                    rows.map((row) => row.track.id),
                    playlist && selectedPlaylist
                      ? {
                          playlistId: selectedPlaylist.id,
                          indices: rows.map((row) => row.index),
                        }
                      : undefined,
                  )
                )
                  e.preventDefault();
              }}
              onDragEnd={() => setDropBoundary(null)}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                  setDropBoundary(null);
              }}
              onDragOver={(e) => {
                if (
                  !playlist ||
                  needle ||
                  busy ||
                  music.libraryBusy ||
                  music.importing ||
                  collection !== "all" ||
                  !hasMusicDrag(e.dataTransfer)
                )
                  return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const rect = e.currentTarget.getBoundingClientRect();
                setDropBoundary(
                  index + (e.clientY > rect.top + rect.height / 2 ? 1 : 0),
                );
              }}
              onDrop={(e) => {
                setDropBoundary(null);
                if (
                  !playlist ||
                  !selectedPlaylist ||
                  needle ||
                  busy ||
                  music.libraryBusy ||
                  music.importing ||
                  collection !== "all"
                )
                  return;
                const payload = readMusicDrag(e.dataTransfer);
                if (!payload) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const boundary =
                  index + (e.clientY > rect.top + rect.height / 2 ? 1 : 0);
                const ids = selectedPlaylist.data.trackIds;
                let next: string[];
                if (
                  payload.playlistId === selectedPlaylist.id &&
                  payload.indices
                ) {
                  if (
                    !payload.indices.every(
                      (i, offset) => ids[i] === payload.ids[offset],
                    )
                  )
                    return;
                  const moving = new Set(payload.indices);
                  next = ids.filter((_, i) => !moving.has(i));
                  const insertion =
                    boundary -
                    payload.indices.filter((i) => i < boundary).length;
                  next.splice(
                    insertion,
                    0,
                    ...payload.indices
                      .slice()
                      .sort((a, b) => a - b)
                      .map((i) => ids[i]),
                  );
                } else {
                  if (!payload.ids.every((id) => tracksById.has(id))) return;
                  const additions = [...new Set(payload.ids)].filter(
                    (id) => !ids.includes(id),
                  );
                  next = [
                    ...ids.slice(0, boundary),
                    ...additions,
                    ...ids.slice(boundary),
                  ];
                }
                if (JSON.stringify(next) === JSON.stringify(ids)) return;
                setBusy(true);
                void updatePlaylist(next).finally(() => setBusy(false));
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                showTrackMenu(e.clientX, e.clientY, track);
              }}
            >
              {selectionMode && (
                <input
                  type="checkbox"
                  aria-label={`곡 선택: ${title}`}
                  checked={selected.has(track.id)}
                  onChange={(e) =>
                    setSelected((previous) => {
                      const next = new Set(previous);
                      if (e.target.checked) next.add(track.id);
                      else next.delete(track.id);
                      return next;
                    })
                  }
                />
              )}
              <div className={`track-play${selectedAlbum ? " album-track" : hasSongColumns ? " song-columns" : ""}`}>
                {isCurrent ? (
                  <IconButton
                    icon={music.playing ? "pause" : "play"}
                    label={music.playing ? "현재 곡 일시 정지" : "현재 곡 이어서 재생"}
                    className="music-current-track"
                    onClick={music.toggle}
                  />
                ) : selectedAlbum ? (
                  <span className="track-number">
                    {track.trackNumber && track.trackNumber > 0
                      ? albumHasMultipleDiscs
                        ? `${track.disc ?? 1} · ${track.trackNumber}`
                        : track.trackNumber
                      : ""}
                  </span>
                ) : (
                  <span className="library-track-art" aria-hidden="true">
                    {track.artwork ? <img src={track.artwork} alt="" loading="lazy" /> : <Icon name="music" />}
                  </span>
                )}
                <span className="library-track-name">
                  <strong title={title}>{title}</strong>
                  {subtitle && <small className="library-track-subtitle" title={subtitle}>{subtitle}</small>}
                  {!selectedAlbum && narrowSubtitle && (
                    <small className="library-track-narrow-subtitle" title={narrowSubtitle}>{narrowSubtitle}</small>
                  )}
                </span>
                {hasSongColumns && <span className="song-artist-column" title={artist}>{artist}</span>}
                {!selectedAlbum && <span className="library-track-album" title={albumName}>{albumName}</span>}
                <span className="library-track-duration">{duration}</span>
              </div>
              <button
                className={`icon-button track-row-control ${track.favorite ? "is-favorite" : ""}`}
                aria-label={`즐겨찾기: ${title}`}
                aria-pressed={!!track.favorite}
                disabled={music.libraryBusy}
                onClick={() =>
                  void music.updateTracks([
                    { track, patch: { favorite: !track.favorite } },
                  ])
                }
              >
                <Icon name="star" />
              </button>
              {playlist && (
                <div className="track-actions track-row-control">
                  <button
                    aria-label={`위로: ${title}`}
                    disabled={busy || !!needle || collection !== "all" || previousPlaylistIndex === undefined}
                    onClick={() => { if (previousPlaylistIndex !== undefined) reorder(index, previousPlaylistIndex); }}
                    data-icon-button=""
                  >
                    <Icon name="back" className="music-move-up" />
                  </button>
                  <button
                    aria-label={`아래로: ${title}`}
                    disabled={busy || !!needle || collection !== "all" || nextPlaylistIndex === undefined}
                    onClick={() => { if (nextPlaylistIndex !== undefined) reorder(index, nextPlaylistIndex); }}
                    data-icon-button=""
                  >
                    <Icon name="forward" className="music-move-down" />
                  </button>
                  <button
                    aria-label={`플레이리스트에서 제거: ${title}`}
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void updatePlaylist(
                        selectedPlaylist!.data.trackIds.filter(
                          (_, i) => i !== index,
                        ),
                      ).finally(() => setBusy(false));
                    }}
                    data-icon-button=""
                  >
                    <Icon name="xmark" />
                  </button>
                </div>
              )}
              <button
                className="icon-button track-row-control"
                aria-label={`더 보기: ${title}`}
                onClick={(e) => {
                  const b = e.currentTarget.getBoundingClientRect();
                  showTrackMenu(b.left, b.bottom, track);
                }}
              >
                <Icon name="ellipsis" />
              </button>
            </div>
          );
        }}
      />
    </MusicSelectionSurface>
  );
  return (
    <main
      className="module-pane music-library"
      style={widths.style}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !e.defaultPrevented &&
          !(e.target as HTMLElement).closest(
            "input,textarea,[contenteditable],.modal",
          )
        ) {
          setSelected(new Set());
          setSelectionMode(false);
          selectionAnchor.current = null;
          albumSelectionAnchor.current = null;
        }
      }}
    >
      <header className="module-header">
        <div className="module-heading">
          <h1>
            {selectedPlaylist?.data.name ||
              (view === "favorites"
                ? "즐겨찾는 노래"
                : view === "recent"
                  ? "최근 추가된 항목"
                  : view === "songs"
                    ? "노래"
                    : view === "listening"
                      ? "최근 들은 곡"
                      : view === "most-played"
                        ? "많이 들은 곡"
                        : view === "artists"
                          ? "아티스트"
                          : view === "genres"
                            ? "장르"
                            : "앨범")}
          </h1>
          <p>
            {albumView
              ? `${albums.length}개의 앨범`
              : `${displayedTracks.length}곡${selectedPlaylist?.data.smart ? " · 조건에 따라 자동 갱신" : ""}`}
          </p>
        </div>
        <div className="music-library-controls">
          <MusicImportBar music={music} collection={collection} change={setCollection} settings={onOpenMusicSettings}/>
          <button
            className="secondary"
            aria-pressed={selectionMode}
            onClick={() => {
              setSelectionMode((value) => !value);
              setSelected(new Set());
              selectionAnchor.current = null;
              albumSelectionAnchor.current = null;
            }}
          >
            {selectionMode ? "선택 완료" : "선택"}
          </button>
          {selectionMode && (
            <span className="music-selection-help">
              빈 곳 드래그 · Shift 추가/범위 · Ctrl 개별 전환 · Alt 제외
            </span>
          )}
          <button className="secondary" disabled={!music.ready} onClick={() => playlistImport.input.current?.click()}>
            플레이리스트 가져오기…
          </button>
          <input ref={playlistImport.input} hidden type="file" accept=".json,.m3u,.m3u8" onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void playlistImport.read(file);
          }} />
          {selectedPlaylist && (
            <>
              <button
                className="secondary"
                onClick={() =>
                  downloadText(
                    playlistJson(
                      {
                        ...selectedPlaylist.data,
                        trackIds: selectedPlaylist.data.smart
                          ? smartMembers.map((t) => t.id)
                          : selectedPlaylist.data.trackIds,
                      },
                      music.tracks,
                    ),
                    selectedPlaylist.data.name + ".json",
                  )
                }
              >
                플레이리스트 JSON 내보내기
              </button>
              <button
                className="secondary"
                disabled={!isDesktop}
                onClick={() =>
                  void invoke("music_export_playlist", {
                    session: repository.session().epoch,
                    name: selectedPlaylist.data.name,
                    ids: visible.map((t) => t.id),
                  }).catch((e) => alert(String(e)))
                }
              >
                M3U8 내보내기…
              </button>
            </>
          )}

          {!selectedPlaylist && !album && (
            <>
              {view === "artists" && (
                <select
                  aria-label="아티스트"
                  value={artistFilter}
                  onChange={(e) => setArtistFilter(e.target.value)}
                >
                  <option value="">모든 아티스트</option>
                  {artists.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              )}
              {view === "genres" && (
                <select
                  aria-label="장르"
                  value={genreFilter}
                  onChange={(e) => setGenreFilter(e.target.value)}
                >
                  <option value="">모든 장르</option>
                  {genres.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              )}
              {!["listening", "most-played"].includes(view) && (
                <select
                  aria-label="음악 정렬"
                  value={sort}
                  onChange={(e) => changeSort(e.target.value as MusicBrowseSort)}
                >
                  <option value="recent">최근 추가순</option>
                  <option value="title">제목순</option>
                  <option value="artist">아티스트순</option>
                  {songView && <option value="album">앨범순</option>}
                  {songView && <option value="duration">시간순</option>}
                </select>
              )}
            </>
          )}
          {!!selected.size && (
            <button
              className="secondary"
              disabled={!isDesktop || music.importing || music.libraryBusy}
              onClick={() => setOffline(true)}
            >
              선택한 곡 PC 보관…
            </button>
          )}
          {!sidebarNavigation && (
            <select
              aria-label="음악 보관함 보기"
              value={view}
              onChange={(e) => {
                setView(e.target.value);
                setLocalAlbum(null);
                setSelected(new Set());
              }}
            >
              <option value="recent">최근 추가된 항목</option>
              <option value="albums">앨범</option>
              <option value="songs">노래</option>
              <option value="favorites">즐겨찾는 노래</option>
              <option value="listening">최근 들은 곡</option>
              <option value="most-played">많이 들은 곡</option>
              <option value="artists">아티스트</option>
              <option value="genres">장르</option>
              <optgroup label="플레이리스트">
                {music.playlists.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.data.smart ? "스마트 · " : ""}
                    {r.data.name}
                  </option>
                ))}
              </optgroup>
            </select>
          )}
          {!!selected.size && (
            <button
              className="secondary"
              disabled={music.libraryBusy}
              onClick={() =>
                setEditing(music.tracks.filter((t) => selected.has(t.id)))
              }
            >
              선택한 {selected.size}노래 정보
            </button>
          )}
          {!sidebarNavigation && (
            <PlaylistAddButton
              disabled={!music.ready}
              onCreate={(kind) =>
                kind === "smart"
                  ? setSmartEditor(null)
                  : setDialog({ name: "" })
              }
            />
          )}
        </div>
      </header>
      <MusicMaintenanceStatus music={allMusic} />
      {playlistImport.error && <div className="music-status" role="alert">
        <p>{playlistImport.error}</p>
        <button className="secondary" onClick={playlistImport.clearError}>닫기</button>
      </div>}
      {revealError && (
        <div className="music-status" role="alert">
          <p>{revealError}</p>
          <button className="secondary" onClick={() => setRevealError("")}>닫기</button>
        </div>
      )}
      {!music.ready ? (
        <div
          className="music-status"
          role={music.loadError ? "alert" : "status"}
        >
          <p>{music.loadError || "보관함을 불러오는 중…"}</p>
          {music.loadError && (
            <button className="secondary" onClick={music.retryLibrary}>
              보관함 다시 불러오기
            </button>
          )}
        </div>
      ) : !music.tracks.length && !selectedPlaylist ? (
        <Empty
          icon="music"
          title="보관함에 음악이 없습니다"
        >
          <button className="primary" onClick={onOpenMusicSettings}>
            음악 가져오기…
          </button>
        </Empty>
      ) : selectedPlaylist || songView ? (
        <section className="album-section">
          <div className="music-detail-actions">
            {displayedTracks.length > 0 && (
              <div className="music-collection-play">
                <button className="primary" onClick={() => music.playTracks(displayedTracks, 0, false)}>
                  <Icon name="play" /> 재생
                </button>
                <button className="secondary" onClick={() => music.playTracks(displayedTracks, Math.floor(Math.random() * displayedTracks.length), true)}>
                  <Icon name="shuffle" /> 임의 재생
                </button>
              </div>
            )}
            {selectedPlaylist?.data.smart && (
              <button
                className="secondary"
                onClick={() => setSmartEditor(selectedPlaylist)}
              >
                스마트 조건 편집
              </button>
            )}
            {selectedPlaylist && (
              <>
                <button
                  className="secondary"
                  onClick={() =>
                    setDialog({
                      id: selectedPlaylist.id,
                      name: selectedPlaylist.data.name,
                    })
                  }
                >
                  이름 변경
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    if (!confirm(`“${selectedPlaylist.data.name}” 플레이리스트를 삭제할까요? 음악 파일은 보관함에 남습니다.`)) return;
                    setBusy(true);
                    void music
                      .deletePlaylist(selectedPlaylist)
                      .then((deleted) => { if (deleted) setView("recent"); })
                      .finally(() => setBusy(false));
                  }}
                >
                  플레이리스트 삭제
                </button>
              </>
            )}
          </div>
          {visibleRows.length ? (
            trackRows(!!selectedPlaylist && !selectedPlaylist.data.smart)
          ) : needle ? (
            <p className="music-status">검색 결과가 없습니다.</p>
          ) : selectedPlaylist ? (
            <p className="music-status">
              {selectedPlaylist.data.smart
                ? "조건에 맞는 곡이 없습니다. 조건을 편집하거나 보관함에 곡을 추가하세요."
                : "곡의 더보기 메뉴에서 이 플레이리스트에 추가하세요."}
            </p>
          ) : (
            <p className="music-status">
              {view === "favorites"
                ? "즐겨찾는 곡이 없습니다. 곡의 별표를 눌러 추가하세요."
                : ["listening", "most-played"].includes(view)
                  ? "아직 재생 기록이 없습니다."
                  : "조건에 맞는 곡이 없습니다."}
            </p>
          )}
        </section>
      ) : (
        <>
          <MusicSelectionSurface
            items={albumSelectionItems}
            selected={selected}
            setSelected={setSelected}
            layout="grid"
          >
            {windowStart > 0 && (
              <div className="music-album-pagination">
                <button className="secondary" onClick={() => {
                  setAlbumWindowStart(Math.max(0, windowStart - 80));
                  if (album) setAlbum(null);
                }}>앞쪽 앨범 보기</button>
              </div>
            )}
            <div className="music-album-grid" ref={grid}>
              {pageAlbums.map((a, index) => {
                const albumSelected = a.tracks.every(track => selected.has(track.id));
                return (
                  <Fragment key={a.key}>
                    <article>
                      <button
                        className="music-album-tile"
                        data-select-key={a.key}
                        data-selected={albumSelected || undefined}
                        aria-pressed={albumSelected}
                        onClick={(e) => {
                          if (e.detail > 1) return;
                          if (
                            e.shiftKey ||
                            e.ctrlKey ||
                            e.metaKey ||
                            e.altKey ||
                            selectionMode
                          ) {
                            const currentIndex = albums.findIndex(
                              (item) => item.key === a.key,
                            );
                            const anchorKey =
                              albumSelectionAnchor.current ??
                              albums.find((item) =>
                                item.tracks.every((track) =>
                                  selected.has(track.id),
                                ),
                              )?.key;
                            const anchorIndex = albums.findIndex(
                              (item) => item.key === anchorKey,
                            );
                            const entries =
                              e.shiftKey && anchorIndex >= 0
                                ? albums.slice(
                                    Math.min(anchorIndex, currentIndex),
                                    Math.max(anchorIndex, currentIndex) + 1,
                                  )
                                : [a];
                            const ids = entries.flatMap((item) =>
                              item.tracks.map((track) => track.id),
                            );
                            if (!e.shiftKey || anchorIndex < 0)
                              albumSelectionAnchor.current = a.key;
                            setSelected((previous) => {
                              const next = new Set(previous);
                              const remove =
                                e.altKey ||
                                (!e.shiftKey &&
                                  ids.every((id) => previous.has(id)));
                              for (const id of ids) {
                                if (remove) next.delete(id);
                                else next.add(id);
                              }
                              return next;
                            });
                          } else {
                            albumSelectionAnchor.current = a.key;
                            setAlbum(album === a.key ? null : a.key);
                          }
                        }}
                        draggable={
                          !music.importing && !music.libraryBusy && !busy
                        }
                        onDragStart={(e) => {
                          const ids = a.tracks.every((track) =>
                            selected.has(track.id),
                          )
                            ? albums.flatMap((item) =>
                                item.tracks
                                  .filter((track) => selected.has(track.id))
                                  .map((track) => track.id),
                              )
                            : a.tracks.map((track) => track.id);
                          if (!writeMusicDrag(e.dataTransfer, ids))
                            e.preventDefault();
                        }}
                        onDoubleClick={(e) => {
                          if (
                            !selectionMode &&
                            !e.shiftKey &&
                            !e.altKey &&
                            !e.ctrlKey &&
                            !e.metaKey
                          )
                            music.playTracks(a.tracks);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          showAlbumMenu(e.clientX, e.clientY, a.tracks);
                        }}
                        onKeyDown={(e) => {
                          if (
                            e.key === "ContextMenu" ||
                            (e.shiftKey && e.key === "F10")
                          ) {
                            e.preventDefault();
                            const bounds =
                              e.currentTarget.getBoundingClientRect();
                            showAlbumMenu(bounds.left, bounds.bottom, a.tracks);
                            return;
                          }
                          if (e.key === "Enter") {
                            if (selectionMode) return;
                            e.preventDefault();
                            music.playTracks(a.tracks);
                          }
                          if(e.shiftKey||e.altKey||e.ctrlKey||e.metaKey||!grid.current)return;
                          const tiles=Array.from(grid.current.querySelectorAll<HTMLButtonElement>(".music-album-tile"));
                          const next=albumFocusIndex(e.key,tiles.indexOf(e.currentTarget),tiles);
                          if(next!==undefined){e.preventDefault();e.stopPropagation();tiles[next]?.focus()}
                        }}
                        aria-expanded={a.key === album}
                        aria-controls={
                          a.key === album ? "music-expanded-album" : undefined
                        }
                        aria-label={`${album === a.key ? "앨범 닫기" : "앨범 열기"}: ${musicLabel(a.name) || "앨범 미상"}`}
                      >
                        <span className="music-album-cover">
                          {a.artwork ? (
                            <img
                              src={a.artwork}
                              alt=""
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <Icon name="music" scale="artwork" />
                          )}
                        </span>
                        <strong title={musicLabel(a.name)}>{musicLabel(a.name) || "앨범 미상"}</strong>
                        <small title={musicLabel(a.artist)}>{musicLabel(a.artist) || "알 수 없는 아티스트"}</small>
                      </button>
                      {!selectionMode && (
                        <div className="music-album-quick-actions">
                          <IconButton
                            icon="play"
                            label={`${musicLabel(a.name) || "앨범 미상"} 재생`}
                            onClick={() => music.playTracks(a.tracks, 0, false)}
                          />
                        </div>
                      )}
                    </article>
                    {selectedAlbum && index === expansionIndex && (
                      <section
                        className="music-album-expansion"
                        ref={expandedAlbum}
                        id="music-expanded-album"
                        aria-labelledby="music-expanded-album-title"
                      >
                        <header className="music-album-heading">
                          <span className="music-album-cover" aria-hidden="true">
                            {selectedAlbum.artwork
                              ? <img src={selectedAlbum.artwork} alt="" />
                              : <Icon name="music" scale="artwork" />}
                          </span>
                          <div>
                            <h2 id="music-expanded-album-title">
                              {musicLabel(selectedAlbum.name) || "앨범 미상"}
                            </h2>
                            <p className="music-album-artist">{musicLabel(selectedAlbum.artist) || "알 수 없는 아티스트"}</p>
                            <p>
                              {selectedAlbum.tracks.length}곡
                              {albumDuration(selectedAlbum.tracks)}
                            </p>
                            <div className="music-collection-play">
                              <button className="primary" onClick={() => music.playTracks(selectedAlbum.tracks, 0, false)}>
                                <Icon name="play" /> 재생
                              </button>
                              <button className="secondary" onClick={() => music.playTracks(selectedAlbum.tracks, Math.floor(Math.random() * selectedAlbum.tracks.length), true)}>
                                <Icon name="shuffle" /> 임의 재생
                              </button>
                            </div>
                          </div>
                          <div className="music-album-tools">
                          <IconButton icon="ellipsis" label="앨범 더 보기"
                              onClick={(event) => {
                                const bounds = event.currentTarget.getBoundingClientRect();
                                showAlbumMenu(bounds.left, bounds.bottom, selectedAlbum.tracks, true);
                              }}
                            />
                            <IconButton icon="xmark" label="앨범 닫기" onClick={() => {
                              closeAlbumFocus.current = selectedAlbum.key;
                              setAlbum(null);
                            }} />
                          </div>
                        </header>
                        {trackRows()}
                      </section>
                    )}
                  </Fragment>
                );
              })}
              {!albums.length && (
                <p className="music-status">검색 결과가 없습니다.</p>
              )}
            </div>
          </MusicSelectionSurface>
          <MoreResults
            shown={pageAlbums.length}
            count={albums.length - windowStart}
            label="앨범"
            onMore={() => setAlbumLimit(naturalEnd + 80)}
          />
        </>
      )}
      {offline && (
        <OfflineDialog
          tracks={music.tracks.filter((t) => selected.has(t.id))}
          music={allMusic}
          onClose={() => setOffline(false)}
        />
      )}
      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "재생", action: () => music.playTracks(menu.tracks) },
            ...(isDesktop && menu.tracks.length === 1 ? [{
              label: "파일 탐색기에서 보기",
              action: () => {
                setRevealError("");
                void invoke("music_reveal_track", {
                  trackId: menu.tracks[0].id,
                  session: repository.session().epoch,
                }).catch((error) => setRevealError("파일 위치를 열 수 없습니다. " + String(error)));
              },
            }] : []),
            {
              label: menu.album ? "앨범 정보" : menu.tracks.every((track) => track.id === menu.tracks[0].id) ? "노래 정보" : "선택한 노래 정보",
              action: () => setEditing([...new Map(menu.tracks.map((track) => [track.id, track])).values()]),
            },
            {
              label: "바로 다음에 재생",
              action: () => music.enqueueTracks(menu.tracks, true),
            },
            {
              label: "맨 나중에 재생",
              action: () => music.enqueueTracks(menu.tracks, false),
            },
            {
              label: "노래 정보 다시 불러오기…",
              separator: true,
              action: () => {
                void music.startMaintenance(
                  "refresh",
                  menu.tracks.map((t) => t.id),
                );
              },
            },
            {
              label: "ReplayGain 계산…",
              action: () => {
                void music.startMaintenance(
                  "replaygain",
                  menu.tracks.map((t) => t.id),
                );
              },
            },
            {
              label: menu.tracks.every((t) => t.favorite)
                ? "즐겨찾기에서 제거"
                : "즐겨찾기에 추가",
              action: () => {
                const favorite = !menu.tracks.every((t) => t.favorite);
                const uniqueTracks = new Map(menu.tracks.map((track) => [track.id, track]));
                void music.updateTracks([...uniqueTracks.values()].map((track) => ({ track, patch: { favorite } })));
              },
            },
            ...music.playlists
              .filter((r) => !r.data.smart)
              .map((r) => ({
                label: "플레이리스트에 추가: " + r.data.name,
                action: () => {
                  void music.savePlaylist(
                    {
                      ...r.data,
                      trackIds: [
                        ...r.data.trackIds,
                        ...menu.tracks.map((t) => t.id),
                      ],
                      updatedAt: new Date().toISOString(),
                    },
                    r.revision,
                  );
                },
              })),
            ...(menu.tracks.length === 1
              ? [
                  {
                    label: "보관함에서 제거",
                    danger: true,
                    separator: true,
                    action: () => setRemoving(menu.tracks[0]),
                  },
                ]
              : []),
          ]}
        />
      )}
      {playlistImport.preview && (
        <PlaylistImportDialog
          preview={playlistImport.preview}
          busy={busy}
          onClose={playlistImport.close}
          onConfirm={() => void playlistImport.confirm(busy, setBusy)}
        />
      )}
      {editing && editing.length > 0 && (
        <TrackEditor
          tracks={editing}
          music={music}
          onClose={() => {
            setEditing(null);
            setSelected(new Set());
          }}
        />
      )}
      {removing && (
        <RemoveTrackDialog
          track={removing}
          music={music}
          onClose={() => {
            setRemoving(null);
            setSelected(new Set());
          }}
        />
      )}
      {smartEditor !== undefined && (
        <SmartPlaylistEditor
          entry={smartEditor ?? undefined}
          music={music}
          onClose={() => setSmartEditor(undefined)}
          onSaved={(id) => {
            setSmartEditor(undefined);
            setView(id);
          }}
        />
      )}
      {dialog && (
        <Modal
          title={dialog.id ? "플레이리스트 이름 변경" : "새 플레이리스트"}
          onClose={() => {
            if (!busy) setDialog(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = dialog.name.trim();
              if (!name || busy) return;
              const existing = music.playlists.find((r) => r.id === dialog.id);
              if (dialog.id && !existing) {
                playlistImport.reportError("이름을 변경할 플레이리스트가 이미 삭제되었습니다.");
                setDialog(null);
                return;
              }
              setBusy(true);
              const data: Playlist = {
                ...existing?.data,
                id: dialog.id || crypto.randomUUID(),
                name,
                trackIds: existing?.data.trackIds ?? [],
                updatedAt: new Date().toISOString(),
              };
              void music
                .savePlaylist(data, existing?.revision ?? 0)
                .then((id) => {
                  if (id) {
                    setView(id);
                    setLocalAlbum(null);
                    setDialog(null);
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            <label>
              이름
              <input
                aria-label="플레이리스트 이름"
                autoFocus
                required
                maxLength={200}
                value={dialog.name}
                onChange={(e) => setDialog({ ...dialog, name: e.target.value })}
              />
            </label>
            <button className="primary" disabled={busy || !dialog.name.trim()}>
              저장
            </button>
          </form>
        </Modal>
      )}
    </main>
  );
}

function albumDuration(tracks: Track[]): string {
  if (
    !tracks.length ||
    tracks.some(
      (t) => !Number.isFinite(t.duration) || !t.duration || t.duration <= 0,
    )
  )
    return "";
  const seconds = tracks.reduce((sum, t) => sum + (t.duration ?? 0), 0);
  if (seconds < 60) return ` · ${Math.floor(seconds)}초`;
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60
    ? ` · ${Math.floor(minutes / 60)}시간 ${minutes % 60}분`
    : ` · ${minutes}분`;
}
