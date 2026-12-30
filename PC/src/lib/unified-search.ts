import type { Note } from "./model";
import type { CalendarEvent } from "./calendar";
import { firstMatchingOccurrence, occurrence } from "./calendar.ts";
import type { JournalEntry } from "./journal";
import type { Track } from "../modules/Music";
import { richText } from "./rich-document.ts";
export type SearchKind = "notes" | "calendar" | "journal" | "music";
export interface SearchTarget {
  id: string;
  nonce: number;
  date?: string;
}
export interface SearchHit {
  key: string;
  kind: SearchKind;
  id: string;
  title: string;
  detail: string;
  date?: string;
  score: number;
}
export interface SearchSources {
  notes: Note[];
  events: CalendarEvent[];
  journal: JournalEntry[];
  tracks: Track[];
}
export const searchLabels: Record<SearchKind, string> = {
  notes: "메모",
  calendar: "일정",
  journal: "감상 기록",
  music: "음악",
};
const normalize = (s: string) =>
  s.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
const initials = Array.from("ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ".normalize("NFKC"));
function matches(value:string,terms:string[]) {
  let dense:string|undefined, korean:string|undefined;
  return terms.every(term=>{
    if(value.includes(term)) return true;
    dense ??= value.replace(/\s/g,"");
    if(dense.includes(term)) return true;
    if(!/^[ᄀ-ᄒ]+$/u.test(term)) return false;
    korean ??= dense.replace(/[가-힣]/gu,c=>initials[Math.floor((c.charCodeAt(0)-44032)/588)]);
    return korean.includes(term);
  });
}
export function unifiedSearch(
  sources: SearchSources,
  query: string,
  kind: SearchKind | "all" = "all",
) {
  const terms = normalize(query.slice(0, 500)).split(" ").filter(Boolean),
    hits: SearchHit[] = [];
  if (!terms.length)
    return {
      items: [],
      total: 0,
      counts: { notes: 0, calendar: 0, journal: 0, music: 0 },
    };
  const add = (
    type: SearchKind,
    id: string,
    title: string,
    detail: string,
    body: string,
    date?: string,
  ) => {
    const hay = normalize(`${title} ${detail} ${body}`);
    if (!terms.length || !matches(hay,terms)) return;
    const name = normalize(title),
      phrase = terms.join(" ");
    const score =
      name === phrase
        ? 0
        : name.startsWith(phrase)
          ? 1
          : terms.every((t) => name.includes(t))
            ? 2
            : 3;
    const text = `${detail} ${body}`.trim();
    const at = Math.max(0, normalize(text).indexOf(terms[0]));
    const excerpt = text
      .slice(Math.max(0, at - 30), Math.max(0, at - 30) + 180)
      .replace(/\s+/g, " ");
    hits.push({
      key: `${type}:${id}:${date ?? ""}`,
      kind: type,
      id,
      title: title || "제목 없음",
      detail: excerpt,
      date,
      score,
    });
  };
  for (const n of sources.notes)
    if (
      !n.deleted &&
      (!n.locked || matches(normalize(n.title),terms))
    )
      add(
        "notes",
        n.id,
        n.title,
        n.locked
          ? "잠긴 메모"
          : `${n.folder ?? ""} ${(n.tags ?? []).join(" ")}`,
        n.locked
          ? ""
          : `${n.bodyDocument ? richText(n.bodyDocument) : n.body} ${n.extra ?? ""} ${(n.tasks ?? []).map((t) => t.text).join(" ")} ${(n.attachments ?? []).map((a) => a.name).join(" ")}`,
      );
  for (const e of sources.events) {
    const base = firstMatchingOccurrence(e, "");
    if (base)
      add(
        "calendar",
        e.id,
        base.event.title,
        `${base.event.date} ${base.event.startTime ?? ""} ${base.event.location ?? ""}`,
        base.event.notes ?? "",
        base.originalDate,
      );
    for (const [date, change] of Object.entries(e.exceptions ?? {}))
      if (!change.cancelled && change.event && date !== base?.originalDate) {
        const o = occurrence(e, date);
        add(
          "calendar",
          e.id,
          o.event.title,
          `${o.event.date} ${o.event.startTime ?? ""} ${o.event.location ?? ""}`,
          o.event.notes ?? "",
          date,
        );
      }
  }
  for (const j of sources.journal.filter(entry=>!entry.deleted))
    add(
      "journal",
      j.id,
      j.title,
      `${j.kind} ${j.creator ?? ""} ${(j.tags ?? []).join(" ")}`,
      [j.memo,j.completedDate,j.startDate].filter(Boolean).join(" "),
    );
  for (const t of sources.tracks)
    if (!t.removedAt)
      add(
        "music",
        t.id,
        t.name,
        `${t.artist ?? ""} ${t.album} ${t.albumArtist ?? ""}`,
        "",
      );
  hits.sort(
    (a, b) =>
      a.score - b.score ||
      a.title.localeCompare(b.title, "ko") ||
      a.key.localeCompare(b.key),
  );
  const counts = { notes: 0, calendar: 0, journal: 0, music: 0 };
  for (const h of hits) counts[h.kind]++;
  const filtered = hits.filter((h) => kind === "all" || h.kind === kind);
  return { items: filtered.slice(0, 120), total: filtered.length, counts };
}
