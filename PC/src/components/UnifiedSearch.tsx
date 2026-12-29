import { useMemo, useState, useEffect, useRef } from "react";
import { Modal } from "./Controls";
import { useRecordList } from "../core/data-store";
import {
  unifiedSearch,
  searchLabels,
  type SearchKind,
  type SearchHit,
} from "../lib/unified-search";
import type { Note } from "../lib/model";
import type { CalendarEvent } from "../lib/calendar";
import type { JournalEntry } from "../lib/journal";
import type { Track } from "../modules/Music";
import "./unified-search.css";
export function UnifiedSearch({
  initialQuery,
  tracks,
  onOpen,
  onClose,
}: {
  initialQuery: string;
  tracks: Track[];
  onOpen: (hit: SearchHit) => void;
  onClose: () => void;
}) {
  const [notes] = useRecordList<Note>("note"),
    [events] = useRecordList<CalendarEvent>("event"),
    [journal] = useRecordList<JournalEntry>("journal");
  const [query, setQuery] = useState(initialQuery),
    [kind, setKind] = useState<SearchKind | "all">("all"),
    [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const results = useMemo(
    () => unifiedSearch({ notes, events, journal, tracks }, query, kind),
    [notes, events, journal, tracks, query, kind],
  );
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  useEffect(() => {
    setActive(0);
  }, [query, kind]);
  useEffect(() => {
    list.current
      ?.querySelectorAll("button")
      [active]?.scrollIntoView({ block: "nearest" });
  }, [active,query,kind]);
  const selected =
    results.items[Math.min(active, Math.max(0, results.items.length - 1))];
  return (
    <Modal className="unified-search-modal" title="통합 검색" onClose={onClose}>
      <div className="unified-search">
        <label>
          검색어
          <input
            ref={input}
            aria-label="전체 기록 검색"
            value={query}
            maxLength={500}
            placeholder="제목·본문·초성 검색 (Ctrl+K)"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive((n) =>
                  Math.min(
                    Math.max(0, n + (e.key === "ArrowDown" ? 1 : -1)),
                    Math.max(0, results.items.length - 1),
                  ),
                );
              }
              if (e.key === "Enter" && selected) {
                e.preventDefault();
                onOpen(selected);
              }
            }}
          />
        </label>
        <label>
          검색 범위
          <select
            aria-label="통합 검색 범위"
            value={kind}
            onChange={(e) => setKind(e.target.value as SearchKind | "all")}
          >
            <option value="all">전체</option>
            {Object.entries(searchLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label} · {results.counts[key as SearchKind]}
              </option>
            ))}
          </select>
        </label>
        <p role="status">
          {!query.trim()
            ? "검색어를 입력하세요."
            : `${results.total}개 결과${results.total > 120 ? " · 상위 120개 표시" : ""}`}
        </p>
        <div ref={list} className="unified-results" aria-label="통합 검색 결과">
          {results.items.map((hit, index) => (
            <button
              key={hit.key}
              className={`unified-result ${selected?.key === hit.key ? "current" : ""}`}
              onFocus={() => setActive(index)}
              onClick={() => onOpen(hit)}
            >
              <span className="unified-category">{searchLabels[hit.kind]}</span>
              <strong>{hit.title}</strong>
              <span>{hit.detail}</span>
            </button>
          ))}
        </div>
        <p className="muted">
          현재 계정의 로컬 기록과 공용 음악을 검색합니다. 잠긴 메모는 제목만
          검색합니다. ↑↓ 선택 · Enter 열기
        </p>
      </div>
    </Modal>
  );
}
