import { today } from "./calendar.ts";
import { normalizeSearchText } from "./search-normalization.ts";

import { matchesSyncPattern, syncContract, validJournalFields } from "./sync-contract.generated.ts";

export const JOURNAL_KINDS = syncContract.journalKinds;
export const JOURNAL_STATUSES = syncContract.journalStatuses;
export type JournalStatus = keyof typeof JOURNAL_STATUSES;
export interface JournalEntry {
  deleted?: boolean;
  id: string;
  title: string;
  kind: string;
  rating: number;
  episodes?: string;
  ova?: string;
  oad?: string;
  sp?: string;
  memo?: string;
  addedAt?: string;
  updatedAt?: string;
  orderKey?: string;
  sourceNumber?: number;
  creator?: string;
  status?: JournalStatus;
  startDate?: string;
  completedDate?: string;
  artwork?: string;
  tags?: string[];
  favorite?: boolean;
  // Existing text is preserved, never displayed or added by this module.
  review?: string;
}
export type JournalFields = Required<
  Pick<
    JournalEntry,
    | "episodes"
    | "ova"
    | "oad"
    | "sp"
    | "memo"
    | "title"
    | "kind"
    | "rating"
    | "creator"
    | "status"
    | "startDate"
    | "completedDate"
    | "artwork"
    | "tags"
    | "favorite"
  >
>;
export function journalFields(entry?: JournalEntry): JournalFields {
  return {
    episodes: entry?.episodes ?? "",
    ova: entry?.ova ?? "",
    oad: entry?.oad ?? "",
    sp: entry?.sp ?? "",
    memo: entry?.memo ?? "",
    title: entry?.title ?? "",
    kind: entry?.kind ?? "영화",
    rating: entry?.rating ?? 0,
    creator: entry?.creator ?? "",
    status: entry?.status ?? (entry ? "unknown" : "planned"),
    startDate: entry?.startDate ?? "",
    completedDate: entry?.completedDate ?? "",
    artwork: entry?.artwork ?? "",
    tags: entry?.tags ?? [],
    favorite: entry?.favorite ?? false,
  };
}
export function journalStatusFields(
  entry: Pick<JournalFields, "status" | "startDate" | "completedDate">,
  status: JournalStatus,
  day = today(),
): Pick<JournalFields, "status" | "completedDate"> {
  const completedDate = status !== "completed" ? "" : entry.completedDate ||
    (entry.status !== "completed" && entry.startDate <= day ? day : "");
  return { status, completedDate };
}
export function journalDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= syncContract.journalDateMin &&
    value <= syncContract.journalDateMax &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function parseJournalTags(text: string) {
  return [
    ...new Set(
      text
        .split(/[,，]/)
        .map((s) => s.trim().replace(/^#+/, ""))
        .filter(Boolean),
    ),
  ];
}
export function validateJournal(value: JournalFields) {
  for (const key of ["episodes", "ova", "oad", "sp"] as const)
    if ((value[key] ?? "").length > syncContract.journalEpisodeLength)
      throw Error("화수 정보는 각각 100자까지 입력하세요.");
  if ((value.memo ?? "").length > syncContract.journalMemoLength)
    throw Error("짧은 메모는 10,000자까지 입력하세요.");
  if (!value.title.trim() || value.title.length > syncContract.journalTitleLength)
    throw Error("작품 이름은 1~500자로 입력하세요.");
  if (!JOURNAL_KINDS.includes(value.kind as (typeof JOURNAL_KINDS)[number]))
    throw Error("분류를 확인하세요.");
  if (!Object.hasOwn(JOURNAL_STATUSES, value.status))
    throw Error("진행 상태를 확인하세요.");
  if (!Number.isInteger(value.rating) || value.rating < 0 || value.rating > syncContract.journalRatingMax)
    throw Error("별점은 미평가 또는 1~5점으로 선택하세요.");
  if (value.creator.length > syncContract.journalCreatorLength)
    throw Error("작가·제작자 이름은 500자까지 입력하세요.");
  for (const d of [value.startDate, value.completedDate])
    if (d && !journalDate(d))
      throw Error("날짜는 1900~2199년의 유효한 날짜로 입력하세요.");
  if (
    value.startDate &&
    value.completedDate &&
    value.completedDate < value.startDate
  )
    throw Error("완료 날짜는 시작 날짜보다 빠를 수 없습니다.");
  if (value.completedDate && value.status !== "completed")
    throw Error("완료 날짜는 감상 완료 상태에서만 입력하세요.");
  if (
    value.tags.length > syncContract.journalTagCount ||
    value.tags.some((s) => !s.trim() || s.length > syncContract.journalTagLength)
  )
    throw Error("태그는 각각 40자, 최대 20개까지 입력하세요.");
  if (
    value.artwork &&
    (value.artwork.length > syncContract.journalArtworkLength ||
      !matchesSyncPattern(value.artwork, syncContract.journalArtworkPattern))
  )
    throw Error("표지 이미지 크기를 확인하세요.");
}
export interface JournalFilter {
  kind: string;
  status: string;
  favorite: boolean;
  tag: string;
  query: string;
  sort: string;
}
export function journalSearchText(e: JournalEntry) {
  return normalizeSearchText([e.title, e.creator, e.kind, e.memo, ...(e.tags ?? [])].join(" "));
}
export function selectJournal(entries: JournalEntry[], f: JournalFilter, searchMatches?: ReadonlySet<string>) {
  const words = normalizeSearchText(f.query).split(" ").filter(Boolean);
  const visible = entries.filter((e) => {
    const matchesFilters =
      (!f.kind || e.kind === f.kind) &&
      (!f.status || (e.status ?? "unknown") === f.status) &&
      (!f.favorite || e.favorite) &&
      (!f.tag || e.tags?.includes(f.tag));
    if (!matchesFilters) return false;
    if (searchMatches) return searchMatches.has(e.id);
    if (!words.length) return true;
    const text = journalSearchText(e);
    return words.every((word) => text.includes(word));
  });
  const titleKeys = new Map<string, string>();
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const titleKey = (entry: JournalEntry) => {
    const cached = titleKeys.get(entry.id);
    if (cached !== undefined) return cached;
    const key = normalizeSearchText(entry.title);
    titleKeys.set(entry.id, key);
    return key;
  };
  const compareTitle = (a: JournalEntry, b: JournalEntry) =>
    compare(titleKey(a), titleKey(b)) || compare(a.id, b.id);
  const date = (e: JournalEntry) => e.completedDate || e.startDate || "";
  return visible.sort((a, b) => {
    if (f.sort === "original") return journalOrder(a, b);
    if (f.sort === "reverse") return journalOrder(b, a);
    if (f.sort === "added")
      return compare(b.addedAt ?? "", a.addedAt ?? "") || journalOrder(a, b);
    if (f.sort === "title") return compareTitle(a, b);
    if (f.sort === "rating") return b.rating - a.rating || compareTitle(a, b);
    return compare(date(b), date(a)) || compareTitle(a, b);
  });
}
export function journalStats(entries: JournalEntry[], year: number) {
  const completed = entries.filter(
    (e) =>
      !e.deleted && e.status === "completed" &&
      e.completedDate &&
      journalDate(e.completedDate) &&
      e.completedDate.slice(0, 4) === String(year),
  );
  const months = Array.from(
    { length: 12 },
    (_, m) =>
      completed.filter((e) => Number(e.completedDate!.slice(5, 7)) === m + 1)
        .length,
  );
  const rated = completed.filter((e) => e.rating >= 1 && e.rating <= 5);
  return {
    total: completed.length,
    months,
    average: rated.length
      ? rated.reduce((s, e) => s + e.rating, 0) / rated.length
      : null,
    kinds: JOURNAL_KINDS.map((kind) => ({
      kind,
      count: completed.filter((e) => e.kind === kind).length,
    })),
  };
}
export function journalChanges(base: JournalFields, next: JournalFields) {
  return Object.fromEntries(
    Object.entries(next).filter(
      ([k, v]) =>
        JSON.stringify(v) !== JSON.stringify(base[k as keyof JournalFields]),
    ),
  );
}

export function isJournalEntry(data: unknown): data is JournalEntry {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  if (typeof d.id !== "string" || !d.id || !validJournalFields(d)) return false;
  try {
    validateJournalMetadata(data as JournalEntry);
    validateJournal(journalFields(data as JournalEntry));
    return true;
  } catch {
    return false;
  }
}

// Visible numbers are derived from all live records, independent of filtering and stable IDs.
export function journalOrder(a: JournalEntry, b: JournalEntry) {
  const key = (e: JournalEntry) => e.orderKey ?? `0:legacy:${e.id}`;
  return key(a) < key(b)
    ? -1
    : key(a) > key(b)
      ? 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0;
}
export function journalNumbers(entries: JournalEntry[]) {
  return new Map([...entries].sort(journalOrder).map((e, i) => [e.id, i + 1]));
}
export function validateJournalMetadata(e: JournalEntry) {
  for (const k of ["addedAt", "updatedAt"] as const) {
    const v = e[k];
    if (
      v !== undefined &&
      !(
        journalDate(v) ||
        (matchesSyncPattern(v, syncContract.journalStampPattern) &&
          journalDate(v.slice(0, 10)) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString() === v)
      )
    )
      throw Error("추가·수정 날짜 형식 오류");
  }
  if (
    e.sourceNumber !== undefined &&
    (!Number.isSafeInteger(e.sourceNumber) || e.sourceNumber < 1)
  )
    throw Error("원본 번호 형식 오류");
  if (e.orderKey !== undefined) {
    const k = e.orderKey;
    if (
      !matchesSyncPattern(k, syncContract.journalInitialOrderPattern) &&
      !(
        matchesSyncPattern(k, syncContract.journalAddedOrderPattern) &&
        journalDate(k.slice(2, 12)) &&
        Number.isFinite(Date.parse(k.slice(2, 26))) &&
        new Date(k.slice(2, 26)).toISOString() === k.slice(2, 26)
      )
    )
      throw Error("기록 순서 형식 오류");
  }
}
export function journalStamp<T extends { id: string }>(
  value: T,
  existing?: { id: string; [key: string]: unknown },
  now = new Date().toISOString(),
) {
  const metadata = existing
    ? Object.fromEntries(
        ["addedAt", "orderKey", "sourceNumber"]
          .filter((k) => Object.hasOwn(existing, k))
          .map((k) => [k, existing[k]]),
      )
    : { addedAt: now, orderKey: `1:${now}:${value.id}` };
  const next = { ...value } as T & Record<string, unknown>;
  for (const k of ["addedAt", "orderKey", "sourceNumber"]) delete next[k];
  return { ...next, ...metadata, updatedAt: now };
}

export function nextJournalTime(
  entries: { orderKey?: string }[],
  now = new Date().toISOString(),
) {
  const latest = entries.reduce(
    (value, e) =>
      e.orderKey?.startsWith("1:") && e.orderKey.slice(2, 26) > value
        ? e.orderKey.slice(2, 26)
        : value,
    "",
  );
  return latest >= now ? new Date(Date.parse(latest) + 1).toISOString() : now;
}

export function journalAddedLabel(raw: string) {
  if (raw.length === 10) return raw;
  const d = new Date(raw);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}


export function journalCsvRows(entries: JournalEntry[]) {
  return entries.map((entry) => [
    entry.title, entry.kind, entry.creator ?? "", JOURNAL_STATUSES[entry.status ?? "unknown"] ?? JOURNAL_STATUSES.unknown,
    String(Number.isFinite(entry.rating) ? Math.trunc(Math.min(5, Math.max(0, entry.rating))) : 0),
    entry.startDate ?? "", entry.completedDate ?? "", entry.tags?.join(", ") ?? "", entry.memo ?? "", entry.review ?? "",
  ]);
}

export function journalCsv(entries: JournalEntry[]) {
  const escape = (text: string) => {
    const safe = /^[\p{White_Space}\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  return "\uFEFF" + [
    ["제목", "분류", "제작자", "상태", "별점", "시작일", "감상일", "태그", "메모", "리뷰"],
    ...journalCsvRows(entries),
  ].map((row) => row.map(escape).join(",")).join("\r\n") + "\r\n";
}
