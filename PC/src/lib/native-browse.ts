import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isDesktop } from "./desktop";
import { JOURNAL_KINDS, journalStats, type JournalEntry } from "./journal";
import { normalizeSearchText } from "./search-normalization";

export function useNativeSearch(rows: { id: string; text: string }[], query: string) {
  const normalized = normalizeSearchText(query);
  const [result, setResult] = useState<{ rows: typeof rows; query: string; ids: Set<string> }>();
  useEffect(() => {
    setResult(undefined);
    if (!isDesktop || !normalized || !rows.length) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const ids = new Set<string>();
      try {
        for (let from = 0; from < rows.length && !cancelled;) {
          const batch: typeof rows = [];
          let length = 0;
          while (from < rows.length && batch.length < 128 && length < 262_144) {
            const row = rows[from++];
            batch.push(row);
            length += row.text.length;
          }
          const indexes = await invoke<number[]>("core_search_matches", {
            query: normalized, texts: batch.map((row) => row.text),
          });
          for (const index of indexes) ids.add(batch[index].id);
        }
        if (!cancelled) setResult({ rows, query: normalized, ids });
      } catch {
        // The provisional UI search stays available if the native query fails.
      }
    }, 100);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [rows, normalized]);
  return result?.rows === rows && result.query === normalized ? result.ids : undefined;
}

export function useNativeJournalStats(entries: JournalEntry[], year: number, enabled: boolean) {
  const [result, setResult] = useState<{ entries: JournalEntry[]; year: number; stats: ReturnType<typeof journalStats> }>();
  useEffect(() => {
    setResult(undefined);
    if (!isDesktop || !enabled) return;
    let cancelled = false;
    const rows = entries.map((entry) => [
      /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(entry.completedDate ?? "")
        ? Number(entry.completedDate!.replaceAll("-", "")) : 0,
      JOURNAL_KINDS.findIndex((kind) => kind === entry.kind),
      entry.rating,
      entry.status === "completed" && !entry.deleted,
    ]);
    void invoke<[number[], number | null]>("core_journal_statistics", {
      rows, year, kinds: JOURNAL_KINDS.length,
    }).then(([counts, average]) => {
      if (cancelled) return;
      const months = counts.slice(0, 12);
      const kinds = JOURNAL_KINDS.map((kind, index) => ({ kind, count: counts[12 + index] }));
      setResult({ entries, year, stats: { months, kinds, average, total: months.reduce((a, b) => a + b, 0) } });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [entries, year, enabled]);
  return result?.entries === entries && result.year === year ? result.stats : undefined;
}
