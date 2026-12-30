import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { appendFeedback, type FeedbackEntry } from "../lib/app-feedback";
import { IconButton, Modal } from "./Controls";

export function useAppFeedback(scope: string) {
  const [entries, setEntries] = useState<FeedbackEntry[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [readThrough, setReadThrough] = useState(0);
  const sequence = useRef(0);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setCurrent(null);
  }, []);
  const clear = useCallback(() => {
    dismiss();
    setEntries([]);
    setReadThrough(sequence.current);
  }, [dismiss]);
  useEffect(() => {
    clear();
  }, [scope, clear]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const notice = useCallback((message: string) => {
    if (currentScope.current !== scope || !message.trim()) return;
    const id = ++sequence.current,
      at = Date.now();
    setEntries((previous) => appendFeedback(previous, message, id, at));
    setCurrent(id);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setCurrent((value) => (value === id ? null : value));
      timer.current = null;
    }, 6000);
  }, [scope]);
  return {
    notice,
    entries,
    message: entries.find((entry) => entry.id === current),
    dismiss,
    clear,
    unread: entries.some((entry) => entry.id > readThrough),
    markRead: () => setReadThrough(sequence.current),
  };
}
export interface AppIssue {
  id: string;
  title: string;
  detail: string;
  actions: ReactNode;
}
export function AppFeedback({
  message,
  issues,
  dismiss,
  showHistory,
}: {
  message?: FeedbackEntry;
  issues: AppIssue[];
  dismiss: () => void;
  showHistory: () => void;
}) {
  if (!message && !issues.length) return null;
  return (
    <section className="app-feedback" aria-label="작업 상태">
      {issues.map((issue) => (
        <div
          key={issue.id}
          className="app-issue"
          role={issue.id === "sync-paused" ? "status" : "alert"}
        >
          <div className="app-issue-text">
            <strong>{issue.title}</strong>
            <details>
              <summary>자세히</summary>
              <p>{issue.detail}</p>
            </details>
          </div>
          <div className="app-feedback-actions">{issue.actions}</div>
        </div>
      ))}
      {message && (
        <div className="app-status" role="status">
          <p title={message.message}>
            {message.message}
            {message.count > 1 && <span> · {message.count}회</span>}
          </p>
          <button className="secondary" onClick={showHistory}>
            자세히
          </button>
          <IconButton icon="xmark" label="상태 안내 닫기" onClick={dismiss} />
        </div>
      )}
    </section>
  );
}
export function FeedbackHistory({
  entries,
  issues,
  onClose,
  onClear,
}: {
  entries: FeedbackEntry[];
  issues: AppIssue[];
  onClose: () => void;
  onClear: () => void;
}) {
  return (
    <Modal title="최근 알림" onClose={onClose} className="feedback-history">
      {issues.length > 0 && (
        <section aria-label="확인이 필요한 항목">
          <h3>확인이 필요한 항목</h3>
          {issues.map((issue) => (
            <div className="feedback-history-entry" key={issue.id}>
              <strong>{issue.title}</strong>
              <p>{issue.detail}</p>
              <div className="app-feedback-actions">{issue.actions}</div>
            </div>
          ))}
        </section>
      )}
      <section aria-label="최근 작업 안내">
        <h3>최근 작업 안내</h3>
        {!entries.length ? (
          <p className="muted">새로운 안내가 없습니다.</p>
        ) : (
          <ol>
            {entries.map((entry) => (
              <li className="feedback-history-entry" key={entry.id}>
                <p>{entry.message}</p>
                <small>
                  {new Date(entry.at).toLocaleTimeString("ko-KR")}
                  {entry.count > 1 ? ` · ${entry.count}회` : ""}
                </small>
              </li>
            ))}
          </ol>
        )}
      </section>
      <p className="muted">최근 30개 안내를 이번 실행 동안만 보관합니다.</p>
      <div className="modal-actions">
        <button
          className="secondary"
          disabled={!entries.length}
          onClick={onClear}
        >
          안내 기록 지우기
        </button>
        <button className="primary" onClick={onClose}>
          완료
        </button>
      </div>
    </Modal>
  );
}
