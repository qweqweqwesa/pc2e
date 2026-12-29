import type { MouseEvent, KeyboardEvent } from "react";
import { Icon } from "../../components/Icon";
import { JOURNAL_STATUSES, type JournalEntry } from "../../lib/journal";
export function JournalRow({
  entry: e,
  number,
  duplicate,
  onOpen,
  onFavorite,
  selecting,
  selected,
  onContext,
}: {
  entry: JournalEntry;
  number?: number;
  duplicate: boolean;
  onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
  onFavorite: () => void;
  selecting: boolean;
  selected: boolean;
  onContext: (event: MouseEvent<HTMLLIElement> | KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const status = JOURNAL_STATUSES[e.status ?? "unknown"];
  const rating = e.rating ? `${e.rating}점` : "미평가";
  const metadata = [e.kind, e.creator, status, rating].filter(Boolean);
  return (
    <li className={`journal-row${selected ? " journal-row-selected" : ""}`} onContextMenu={onContext}>
      <button
        className="journal-row-open"
        aria-label={[e.title, ...metadata, number == null ? "" : `${number}번`, duplicate ? "중복 후보" : "", selecting ? "선택" : "보기"].filter(Boolean).join(", ")}
        aria-pressed={selecting ? selected : undefined}
        onClick={onOpen}
        onKeyDown={event => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) onContext(event);
        }}
      >
        {selecting && <span className="journal-selection-mark" aria-hidden="true">{selected ? "✓" : ""}</span>}
        {e.artwork ? (
          <img
            className="journal-row-artwork"
            src={e.artwork}
            alt=""
            loading="lazy"
          />
        ) : (
          <span className="journal-row-artwork journal-artwork-placeholder" aria-hidden="true"><Icon name="video" /></span>
        )}
        <span className="journal-row-description">
          <span className="journal-row-title">{e.title}</span>
          {e.creator && <span className="journal-row-creator">{e.creator}</span>}
          <span className="journal-row-subtitle">
            {[e.kind, status, rating].filter(Boolean).join(" · ")}
          </span>
          {duplicate && (
            <span className="journal-duplicate-label">중복 후보</span>
          )}
        </span>
        {number != null && <span className="journal-row-number" aria-hidden="true">{number}번</span>}
        {!selecting && <Icon name="forward" />}
      </button>
      {!selecting && <button
        className={`journal-favorite ${e.favorite ? "active" : ""}`}
        aria-label={`${e.title} 즐겨찾기`}
        aria-pressed={!!e.favorite}
        onClick={onFavorite}
        onKeyDown={event => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) onContext(event);
        }}
        data-icon-button=""
      >
        <Icon name="star" />
      </button>}
    </li>
  );
}
