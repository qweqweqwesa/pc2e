export const SEARCH_ENGINES = {
  duckduckgo: "DuckDuckGo",
  google: "Google",
  bing: "Bing",
  naver: "네이버",
} as const;
export type SearchEngine = keyof typeof SEARCH_ENGINES;
export interface ReaderArticle {
  title: string;
  byline: string;
  paragraphs: string[];
}
export interface BrowserRecord {
  id: string;
  title: string;
  url?: string;
  recordType?: "bookmark" | "folder" | "reading" | "history" | "preferences";
  folderId?: string;
  favorite?: boolean;
  read?: boolean;
  order?: number;
  visitedAt?: string;
  visits?: number;
  article?: ReaderArticle;
  searchEngine?: SearchEngine;
  historyEnabled?: boolean;
}
export function browserURL(text: string) {
  const value = text.trim();
  if (value.length > 8192 || /[\u0000-\u001f\u007f]/.test(value))
    throw Error("웹 주소를 확인하세요.");
  const url = new URL(value);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.hostname.endsWith(".localhost") ||
    (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      url.port === "1420")
  )
    throw Error(
      "HTTP·HTTPS 웹 주소만 열 수 있습니다. 앱 내부 주소와 로그인 정보가 포함된 주소는 허용하지 않습니다.",
    );
  return url.href;
}
export function browserDestination(
  input: string,
  engine: SearchEngine = "duckduckgo",
) {
  const s = input.trim();
  if (!s) throw Error("웹 주소나 검색어를 입력하세요.");
  if (s.length > 8192 || /[\u0000-\u001f\u007f]/.test(s))
    throw Error("입력 길이나 문자를 확인하세요.");
  if (/^https?:/i.test(s)) return browserURL(s);
  const hostPort = /^(localhost|\[[\da-f:]+\]|[\d.]+):\d+(?:[/?#]|$)/i.test(s);
  if (!hostPort && /^[a-z][\w+.-]*:/i.test(s))
    throw Error("HTTP·HTTPS 주소만 열 수 있습니다.");
  if (
    !/\s/.test(s) &&
    (hostPort ||
      /^(localhost|\[[\da-f:]+\])(?:[/?#]|$)/i.test(s) ||
      /^[^/?#@]+\.[^/?#@]+(?:[/?#]|$)/u.test(s))
  )
    return browserURL("https://" + s);
  const templates = {
    duckduckgo: "https://duckduckgo.com/?q=",
    google: "https://www.google.com/search?q=",
    bing: "https://www.bing.com/search?q=",
    naver: "https://search.naver.com/search.naver?query=",
  };
  return templates[engine] + encodeURIComponent(s);
}
export function validReaderArticle(value: unknown): value is ReaderArticle {
  if (!value || typeof value !== "object") return false;
  const a = value as ReaderArticle;
  return (
    typeof a.title === "string" &&
    a.title.length <= 500 &&
    typeof a.byline === "string" &&
    a.byline.length <= 500 &&
    Array.isArray(a.paragraphs) &&
    a.paragraphs.length > 0 &&
    a.paragraphs.length <= 800 &&
    a.paragraphs.every((p) => typeof p === "string" && p.length <= 120000) &&
    a.paragraphs.reduce((n, p) => n + p.length, 0) <= 120000
  );
}
export function validBrowserRecord(value: unknown): value is BrowserRecord {
  if (!value || typeof value !== "object") return false;
  const b = value as BrowserRecord;
  if (
    typeof b.id !== "string" ||
    !b.id ||
    typeof b.title !== "string" ||
    b.title.length > 1000
  )
    return false;
  const type = b.recordType ?? "bookmark";
  if (
    !["bookmark", "reading", "folder", "history", "preferences"].includes(type)
  )
    return false;
  if (["bookmark", "reading", "history"].includes(type)) {
    try {
      if (typeof b.url !== "string") return false;
      browserURL(b.url);
    } catch {
      return false;
    }
  }
  for (const k of ["favorite", "read", "historyEnabled"] as const)
    if (b[k] !== undefined && typeof b[k] !== "boolean") return false;
  if (
    b.folderId !== undefined &&
    (typeof b.folderId !== "string" || b.folderId.length > 100)
  )
    return false;
  if (
    b.order !== undefined &&
    (!Number.isFinite(b.order) || Math.abs(b.order) > 1000000)
  )
    return false;
  if (
    b.visits !== undefined &&
    (!Number.isInteger(b.visits) || b.visits < 1 || b.visits > 100000000)
  )
    return false;
  if (
    b.visitedAt !== undefined &&
    (typeof b.visitedAt !== "string" ||
      !Number.isFinite(Date.parse(b.visitedAt)))
  )
    return false;
  if (type === "history" && (!b.visitedAt || !b.visits)) return false;
  if (
    b.searchEngine !== undefined &&
    !Object.hasOwn(SEARCH_ENGINES, b.searchEngine)
  )
    return false;
  if (b.article !== undefined && !validReaderArticle(b.article)) return false;
  return true;
}
export function browserSuggestions(
  records: BrowserRecord[],
  query: string,
  includeHistory = true,
) {
  const q = query.trim().toLocaleLowerCase();
  const seen = new Set<string>();
  return records
    .filter(
      (r) =>
        (r.recordType ?? "bookmark") === "bookmark" ||
        r.recordType === "reading" ||
        (includeHistory && r.recordType === "history"),
    )
    .sort(
      (a, b) =>
        Number(b.favorite ?? false) - Number(a.favorite ?? false) ||
        (b.visitedAt ?? "").localeCompare(a.visitedAt ?? ""),
    )
    .filter((r) => {
      if (
        !r.url ||
        seen.has(r.url) ||
        (q && !`${r.title} ${r.url}`.toLocaleLowerCase().includes(q))
      )
        return false;
      seen.add(r.url);
      return true;
    })
    .slice(0, 8);
}
export function historyBefore(
  range: "hour" | "day" | "week" | "all",
  now = Date.now(),
) {
  return range === "all"
    ? 0
    : now - { hour: 3600000, day: 86400000, week: 604800000 }[range];
}
export function historyToPrune(records: BrowserRecord[], now = Date.now()) {
  return records
    .filter((r) => r.recordType === "history")
    .sort((a, b) => (b.visitedAt ?? "").localeCompare(a.visitedAt ?? ""))
    .filter(
      (r, i) => i >= 500 || Date.parse(r.visitedAt ?? "") < now - 90 * 86400000,
    )
    .map((r) => r.id);
}

export function sameBrowserRecord(a: unknown, b: unknown): boolean {
  const canonical = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([, x]) => x !== undefined)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, canonical(x)]),
          )
        : v;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
