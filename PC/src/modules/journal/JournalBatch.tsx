import { useState } from "react";
import { Modal } from "../../components/Controls";
import {
  collectionStore,
  getDataStatus,
  useRecordList,
} from "../../core/data-store";
import {
  JOURNAL_KINDS,
  JOURNAL_STATUSES,
  journalFields,
  type JournalEntry,
  type JournalFields,
} from "../../lib/journal";
import {
  parseJournalBatch,
  inspectJournalBatch,
  type JournalBatchRow,
} from "../../lib/journal-batch";
export function JournalBatch({ onClose }: { onClose: () => void }) {
  const [allEntries] = useRecordList<JournalEntry>("journal");
  const entries=allEntries.filter(entry=>!entry.deleted);
  const [epoch] = useState(() => getDataStatus().epoch);
  const [text, setText] = useState(""),
    [defaults, setDefaults] = useState(journalFields);
  const [rows, setRows] = useState<JournalBatchRow[] | null>(null),
    [error, setError] = useState("");
  const [choices, setChoices] = useState<
    Record<number, { signature: string; checked: boolean }>
  >({});
  const inspected = inspectJournalBatch(rows ?? [], entries);
  const checked = (row: (typeof inspected)[number]) =>
    !row.error &&
    (choices[row.line]?.signature === row.signature
      ? choices[row.line].checked
      : !row.duplicate);
  const selected = inspected.filter(checked);
  const update = <K extends keyof JournalFields>(
    key: K,
    value: JournalFields[K],
  ) => setDefaults((s) => ({ ...s, [key]: value }));
  const close = () => {
    if (text.trim() && !confirm("입력한 목록을 버릴까요?")) return;
    onClose();
  };
  return (
    <Modal title="여러 작품 추가" onClose={close} className="journal-batch">
      {!rows ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            try {
              setRows(parseJournalBatch(text, defaults));
              setChoices({});
              setError("");
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <p className="muted">
            작품 이름을 한 줄에 하나씩 입력하세요. 최대 200개.
          </p>
          <label>
            작품 목록
            <textarea
              autoFocus
              rows={8}
              maxLength={100000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"달의 책\n보는 중인 영화"}
            />
          </label>
          <div className="form-row">
            <label>
              공통 분류
              <select
                aria-label="공통 분류"
                value={defaults.kind}
                onChange={(e) => update("kind", e.target.value)}
              >
                {JOURNAL_KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              공통 진행 상태
              <select
                aria-label="공통 진행 상태"
                value={defaults.status}
                onChange={(e) =>
                  setDefaults((s) => ({
                    ...s,
                    status: e.target.value as JournalFields["status"],
                    completedDate:
                      e.target.value === "completed" ? s.completedDate : "",
                  }))
                }
              >
                {Object.entries(JOURNAL_STATUSES).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-row">
            <label>
              공통 시작 날짜
              <input
                type="date"
                min="1900-01-01"
                max="2199-12-31"
                value={defaults.startDate}
                onChange={(e) => update("startDate", e.target.value)}
              />
            </label>
            <label>
              공통 완료 날짜
              <input
                type="date"
                min={defaults.startDate || "1900-01-01"}
                max="2199-12-31"
                disabled={defaults.status !== "completed"}
                value={defaults.completedDate}
                onChange={(e) => update("completedDate", e.target.value)}
              />
            </label>
          </div>
          <p className="muted">
            별점·태그는 추가 후 작품별로 편집할 수 있어요.
          </p>
          {error && (
            <p role="alert" className="journal-error">
              {error}
            </p>
          )}
          <footer>
            <button type="button" className="secondary" onClick={close}>
              취소
            </button>
            <button className="primary">미리보기</button>
          </footer>
        </form>
      ) : (
        <>
          <p>
            {inspected.length}개 중 {selected.length}개 선택 · 중복 후보{" "}
            {inspected.filter((r) => r.duplicate).length}개 · 오류{" "}
            {inspected.filter((r) => r.error).length}개
          </p>
          <p className="muted">
            중복 후보는 기본 제외됩니다. 다시 감상한 작품처럼 별도 기록이
            필요하면 직접 선택하세요. 분류와 제목으로 비교하며,
            공백·대소문자·전각 문자는 구분하지 않습니다. 작가·판본이 다른 동명
            작품일 수 있어요.
          </p>
          <div className="journal-batch-scroll">
            <table>
              <thead>
                <tr>
                  <th>추가</th>
                  <th>줄</th>
                  <th>작품 / 작가</th>
                  <th>확인</th>
                </tr>
              </thead>
              <tbody>
                {inspected.map((row) => (
                  <tr key={row.line}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${row.line}행 추가`}
                        disabled={!!row.error}
                        checked={checked(row)}
                        onChange={(e) =>
                          setChoices((s) => ({
                            ...s,
                            [row.line]: {
                              signature: row.signature,
                              checked: e.target.checked,
                            },
                          }))
                        }
                      />
                    </td>
                    <td>{row.line}</td>
                    <td>
                      <strong>{row.fields.title || "이름 없음"}</strong>
                      <small>{row.fields.creator}</small>
                    </td>
                    <td>
                      {row.error ? (
                        <span className="journal-error">{row.error}</span>
                      ) : row.duplicate ? (
                        <>
                          <span className="journal-duplicate-label">
                            중복 후보
                          </span>
                          <small>
                            {row.existingMatches.length
                              ? `보관함: ${row.existingMatches.map((e) => [e.title, e.creator, e.completedDate].filter(Boolean).join(" · ")).join(", ")}`
                              : ""}
                            {row.inputMatches.length
                              ? ` · 입력 ${row.inputMatches.map((r) => r.line).join(", ")}행과 같음`
                              : ""}
                          </small>
                        </>
                      ) : (
                        "새 작품"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && (
            <p role="alert" className="journal-error">
              {error}
            </p>
          )}
          <footer>
            <button
              className="secondary"
              onClick={() => {
                setRows(null);
                setError("");
              }}
            >
              목록 수정
            </button>
            <button className="secondary" onClick={close}>
              취소
            </button>
            <button
              className="primary"
              disabled={!selected.length}
              onClick={() => {
                try {
                  const state = getDataStatus(),
                    store = collectionStore("journal");
                  if (!state.ready || state.epoch !== epoch)
                    throw Error(
                      "계정이 변경되었습니다. 창을 닫고 다시 열어 주세요.",
                    );
                  if (store.error)
                    throw Error("미저장 기록의 오류를 먼저 해결해 주세요.");
                  // Recheck the latest optimistic snapshot, including pending additions.
                  const live = inspectJournalBatch(
                    rows,
                    store.getSnapshot() as unknown as JournalEntry[],
                  );
                  for (const row of selected)
                    if (
                      live.find((r) => r.line === row.line)?.signature !==
                      row.signature
                    )
                      throw Error(
                        "중복 후보가 변경되었습니다. 선택 목록을 다시 확인하세요.",
                      );
                  for (const row of selected)
                    store.create({ id: crypto.randomUUID(), ...row.fields });
                  onClose();
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              {selected.length}개 추가
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
