import { Modal } from "../../components/Controls";
import type { journalStats } from "../../lib/journal";

export function JournalStatistics({ stats, year, years, onYearChange, onClose }: {
  stats: ReturnType<typeof journalStats>;
  year: number;
  years: number[];
  onYearChange: (year: number) => void;
  onClose: () => void;
}) {
  const maxCount = Math.max(1, ...stats.months);
  return (
    <Modal title="감상 통계" onClose={onClose}>
      <section className="journal-summary" aria-label="연간 감상 통계">
        <div className="journal-stat-heading">
          <select
            aria-label="통계 연도"
            value={year}
            onChange={(e) => onYearChange(Number(e.target.value))}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}년
              </option>
            ))}
          </select>
        </div>
        <div className="journal-stat-content">
          <div className="journal-totals">
            <strong>
              {stats.total}
              <small>작품 완료</small>
            </strong>
            <span>
              평균 별점{" "}
              {stats.average === null ? "—" : stats.average.toFixed(1)}
            </span>
            <p>
              {stats.kinds
                .filter((k) => k.count)
                .map((k) => `${k.kind} ${k.count}`)
                .join(" · ") || "완료 기록을 남겨 보세요"}
            </p>
          </div>
          <div
            className="journal-months"
            role="img"
            aria-label={`${year}년 월별 완료 작품 수: ${stats.months.map((n, i) => `${i + 1}월 ${n}개`).join(", ")}`}
          >
            {stats.months.map((n, i) => (
              <div
                key={i}
                className="journal-month"
                title={`${i + 1}월 ${n}개`}
              >
                <span>{n || ""}</span>
                <div className="journal-bar-track">
                  <i
                    style={{
                      height: `${n ? Math.max(3, (n / maxCount) * 100) : 0}%`,
                    }}
                  />
                </div>
                <small>{i + 1}월</small>
              </div>
            ))}
          </div>
        </div>
        <small className="muted">
          전체 보관함 기준 · 완료 날짜가 없는 작품은 집계에서 제외
        </small>
      </section>
    </Modal>
  );
}
