import type { Track } from "../modules/Music";
export function musicLabel(value?: string) {
  return value?.replace(/\s+/gu, " ").trim() ?? "";
}

export function trackTitle(track: Track) {
  const title = musicLabel(track.name);
  if (title) return title;
  const file = track.fileName || track.externalFile?.relativePath || track.mediaFile?.relativePath;
  const fileTitle = file?.split(/[\\/]/u).pop()?.replace(/(.)\.[^.]+$/u, "$1");
  return musicLabel(fileTitle) || "제목 없는 곡";
}

export function timeLabel(seconds: number) {
  const value = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minute = Math.floor(value / 60);
  const second = String(value % 60).padStart(2, "0");
  return value >= 3600
    ? `${Math.floor(value / 3600)}:${String(minute % 60).padStart(2, "0")}:${second}`
    : `${minute}:${second}`;
}

export function normalizeMusicSearch(value?: string) {
  return musicLabel(value).normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC").toLocaleLowerCase("ko");
}

const searchFields = new WeakMap<Track, string[]>();
export function matchesMusicTrack(track: Track, normalizedQuery: string) {
  if (!normalizedQuery) return true;
  let fields = searchFields.get(track);
  if (!fields) {
    fields = [trackTitle(track), track.album, track.artist, track.albumArtist, track.genre].map(normalizeMusicSearch);
    searchFields.set(track, fields);
  }
  return fields.some((value) => value.includes(normalizedQuery));
}

export const compareMusicText = new Intl.Collator("ko").compare;
export const compareMusicName = new Intl.Collator("ko", { numeric: true })
  .compare;
export function musicAlbumKey(track: Track) {
  return JSON.stringify([
    track.album,
    track.albumArtist?.trim() ||
      (track.compilation ? "여러 아티스트" : track.artist?.trim()) ||
      "",
  ]);
}
export function groupMusicAlbums(tracks: Track[]) {
  const groups = new Map<string, Track[]>();
  for (const track of tracks) {
    const key = musicAlbumKey(track);
    const group = groups.get(key);
    if (group) group.push(track);
    else groups.set(key, [track]);
  }
  return [...groups].map(([key, items]) => {
    items.sort(
      (a, b) =>
        (a.disc ?? 1) - (b.disc ?? 1) ||
        (a.trackNumber ?? Number.MAX_SAFE_INTEGER) -
          (b.trackNumber ?? Number.MAX_SAFE_INTEGER) ||
        compareMusicText(a.name, b.name),
    );
    return {
      key,
      tracks: items,
      name: items[0].album,
      artist:
        items[0].albumArtist?.trim() ||
        (items[0].compilation ? "여러 아티스트" : items[0].artist?.trim()),
      artwork: items.find((t) => t.artwork)?.artwork,
      added: items.reduce(
        (latest, t) => (t.addedAt && t.addedAt > latest ? t.addedAt : latest),
        "",
      ),
    };
  });
}

export type MusicBrowseSort = "recent" | "title" | "artist" | "album" | "duration";
export function sortMusicAlbums(albums: ReturnType<typeof groupMusicAlbums>, sort: MusicBrowseSort) {
  return [...albums].sort(
    (a, b) =>
      (sort === "recent"
        ? b.added.localeCompare(a.added)
        : sort === "artist"
          ? compareMusicText(a.artist ?? "", b.artist ?? "")
          : 0) ||
      compareMusicName(a.name, b.name) ||
      a.key.localeCompare(b.key),
  );
}
export function browseMusicTracks(
  tracks: Track[],
  view: string,
  stats: Record<string, { count: number; lastPlayed: string }>,
  artist: string,
  genre: string,
  sort: MusicBrowseSort,
  descending = false,
): Track[] {
  const matching = tracks
    .filter((t) =>
      view === "favorites"
        ? !!t.favorite
        : view === "listening"
          ? !!stats[t.id]?.lastPlayed
          : view === "most-played"
            ? (stats[t.id]?.count ?? 0) > 0
            : view === "artists"
              ? !artist || (t.artist || "알 수 없는 아티스트") === artist
              : view === "genres"
                ? !genre || (t.genre || "장르 없음") === genre
                : true,
    );
  if (view === "listening") return matching.sort((a, b) =>
    (stats[b.id]?.lastPlayed ?? "").localeCompare(stats[a.id]?.lastPlayed ?? "") || a.id.localeCompare(b.id));
  if (view === "most-played") return matching.sort((a, b) =>
    (stats[b.id]?.count ?? 0) - (stats[a.id]?.count ?? 0) || a.id.localeCompare(b.id));
  const direction = descending ? -1 : 1;
  return matching.map(track => ({
    track,
    title: trackTitle(track),
    text: sort === "artist" ? musicLabel(track.artist) : sort === "album" ? musicLabel(track.album) : "",
    duration: Number.isFinite(track.duration) ? track.duration! : 0,
  })).sort((a, b) => {
      if (sort === "recent") {
        const order = (b.track.addedAt ?? "").localeCompare(a.track.addedAt ?? "");
        if (order) return order;
      }
      const primary = sort === "artist"
        ? compareMusicText(a.text, b.text)
        : sort === "album"
          ? compareMusicName(a.text, b.text)
          : sort === "duration"
            ? a.duration - b.duration
            : compareMusicName(a.title, b.title);
      return primary * direction || compareMusicName(a.title, b.title) || a.track.id.localeCompare(b.track.id);
    }).map(({ track }) => track);
}
