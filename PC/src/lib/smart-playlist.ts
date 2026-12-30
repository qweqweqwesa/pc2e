import type { Track } from "../modules/Music";
export type PlayStats = Record<string, { count: number; lastPlayed: string }>;
export interface SmartRule {
  field: "name" | "artist" | "album" | "favorite" | "addedDays" | "plays";
  op: "contains" | "is" | "not" | "less" | "more";
  value: string;
}
export interface SmartPlaylist {
  version: 1;
  match: "all" | "any";
  rules: SmartRule[];
  sort: "name" | "added" | "plays" | "lastPlayed";
  descending: boolean;
  limit: number;
}
export const defaultSmart = (): SmartPlaylist => ({
  version: 1,
  match: "all",
  rules: [{ field: "favorite", op: "is", value: "true" }],
  sort: "name",
  descending: false,
  limit: 0,
});
export function validSmart(value: unknown): value is SmartPlaylist {
  const s = value as SmartPlaylist;
  if (
    !s ||
    s.version !== 1 ||
    !["all", "any"].includes(s.match) ||
    !["name", "added", "plays", "lastPlayed"].includes(s.sort) ||
    typeof s.descending !== "boolean" ||
    !Number.isInteger(s.limit) ||
    s.limit < 0 ||
    s.limit > 10000 ||
    !Array.isArray(s.rules) ||
    !s.rules.length ||
    s.rules.length > 12
  )
    return false;
  return s.rules.every((r) => {
    if (!r || typeof r.value !== "string" || r.value.length > 200) return false;
    if (["name", "artist", "album"].includes(r.field))
      return ["contains", "is", "not"].includes(r.op) && !!r.value.trim();
    if (r.field === "favorite")
      return r.op === "is" && ["true", "false"].includes(r.value);
    if (r.field === "addedDays")
      return (
        r.op === "less" &&
        /^\d+$/.test(r.value) &&
        +r.value >= 1 &&
        +r.value <= 36500
      );
    if (r.field === "plays")
      return (
        ["less", "more", "is"].includes(r.op) &&
        /^\d+$/.test(r.value) &&
        +r.value <= 100000000
      );
    return false;
  });
}
const text = (s: string) => s.normalize("NFKC").trim().toLocaleLowerCase();
export function smartTracks(
  tracks: Track[],
  value: unknown,
  stats: PlayStats = {},
  now = Date.now(),
): Track[] {
  if (!validSmart(value)) return [];
  const match = (t: Track, r: SmartRule) => {
    if (r.field === "favorite") return !!t.favorite === (r.value === "true");
    if (r.field === "addedDays") {
      const added = Date.parse(t.addedAt ?? "");
      return (
        Number.isFinite(added) &&
        added <= now &&
        added >= now - Number(r.value) * 86400000
      );
    }
    if (r.field === "plays") {
      const n = stats[t.id]?.count ?? 0;
      return r.op === "less"
        ? n < +r.value
        : r.op === "more"
          ? n > +r.value
          : n === +r.value;
    }
    const hay = text(
        r.field === "name"
          ? t.name
          : r.field === "album"
            ? t.album
            : (t.artist ?? ""),
      ),
      needle = text(r.value);
    return r.op === "is"
      ? hay === needle
      : r.op === "not"
        ? !hay.includes(needle)
        : hay.includes(needle);
  };
  const result = tracks.filter(
    (t) =>
      !t.removedAt &&
      (value.match === "all"
        ? value.rules.every((r) => match(t, r))
        : value.rules.some((r) => match(t, r))),
  );
  const date = (s: string | undefined) => {
    const n = Date.parse(s ?? "");
    return Number.isFinite(n) ? n : 0;
  };
  result.sort((a, b) => {
    const n =
      value.sort === "name"
        ? a.name.localeCompare(b.name, "ko")
        : value.sort === "added"
          ? date(a.addedAt) - date(b.addedAt)
          : value.sort === "plays"
            ? (stats[a.id]?.count ?? 0) - (stats[b.id]?.count ?? 0)
            : date(stats[a.id]?.lastPlayed) - date(stats[b.id]?.lastPlayed);
    return (value.descending ? -n : n) || a.id.localeCompare(b.id);
  });
  return value.limit ? result.slice(0, value.limit) : result;
}
export function playStatistics(
  records: { trackId?: string; playedAt?: string }[],
): PlayStats {
  const result: PlayStats = Object.create(null);
  for (const r of records) {
    if (!r.trackId || !r.playedAt || !Number.isFinite(Date.parse(r.playedAt)))
      continue;
    const old = result[r.trackId];
    result[r.trackId] = {
      count: Math.min(100000000, (old?.count ?? 0) + 1),
      lastPlayed:
        !old || r.playedAt > old.lastPlayed ? r.playedAt : old.lastPlayed,
    };
  }
  return result;
}
