import { journalDuplicates } from "../../lib/journal-batch";
import { useRef, useState } from "react";
import { journalStatusChange } from "../../lib/native-features";
import { Modal } from "../../components/Controls";
import {
  JOURNAL_KINDS,
  JOURNAL_STATUSES,
  journalFields,
  journalAddedLabel,
  journalChanges,
  parseJournalTags,
  validateJournal,
  type JournalEntry,
  type JournalFields,
} from "../../lib/journal";

export function JournalEditor({
  entry,
  entries,
  onClose,
  onSave,
  onDelete,
}: {
  entry?: JournalEntry;
  entries: JournalEntry[];
  onClose: () => void;
  onSave: (fields: JournalFields) => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(() => journalFields(entry));
  const parts=/^(?:(\d+)\/)?(\d+)$/.exec(draft.episodes.trim());
  const watched=Number(parts?.[1]??0),total=Number(parts?.[2]??0);
  const [tags, setTags] = useState(draft.tags.join(", "));
  const [error, setError] = useState("");
  const [changingStatus, setChangingStatus] = useState(false);
  const statusInFlight = useRef(false);
  async function changeStatus(status: JournalFields["status"]) {
    if (statusInFlight.current) return;
    statusInFlight.current = true;
    setChangingStatus(true);
    try {
      const patch = await journalStatusChange(draft, status);
      setDraft((current) => ({ ...current, ...patch }));
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      statusInFlight.current = false;
      setChangingStatus(false);
    }
  }
  const base = journalFields(entry);
  const duplicates = journalDuplicates(entries, draft, entry?.id);
  const close = () => {
    if (
      (Object.keys(journalChanges(base, draft)).length ||
        tags !== base.tags.join(", ")) &&
      !confirm("수정한 내용을 버릴까요?")
    )
      return;
    onClose();
  };
  const update = <K extends keyof JournalFields>(
    key: K,
    value: JournalFields[K],
  ) => setDraft((s) => ({ ...s, [key]: value }));
  return (
    <Modal
      title={entry ? "감상 기록 편집" : "감상 기록 추가"}
      onClose={close}
      className="journal-editor"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (statusInFlight.current) return;
          try {
            const value = {
              ...draft,
              title: draft.title.trim(),
              creator: draft.creator.trim(),
              tags: parseJournalTags(tags),
            };
            validateJournal(value);
            onSave(value);
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <fieldset className="journal-editor-section">
          <legend>작품 정보</legend>
          <label>
            작품 이름
            <input
              autoFocus
              required
              maxLength={500}
              value={draft.title}
              onChange={(e) => update("title", e.target.value)}
            />
          </label>
          {duplicates.length > 0 && (
            <p className="journal-duplicate-warning" role="status">
              같은 분류·제목의 중복 후보가 {duplicates.length}개 있어요. 저장할 때
              별도 기록인지 확인합니다.
            </p>
          )}
          <label>
            작가·제작자
            <input
              maxLength={500}
              value={draft.creator}
              onChange={(e) => update("creator", e.target.value)}
            />
          </label>
          <label>
            분류
            <select
              aria-label="분류"
              value={draft.kind}
              onChange={(e) => update("kind", e.target.value)}
            >
              {JOURNAL_KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        </fieldset>
        <fieldset className="journal-editor-section">
          <legend>감상</legend>
          <div className="form-row">
            <label>
              진행 상태
              <select
                aria-label="진행 상태"
                value={draft.status}
                disabled={changingStatus}
                onChange={(e) => void changeStatus(e.target.value as JournalFields["status"])}
              >
                {Object.entries(JOURNAL_STATUSES).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              별점
              <select
                aria-label="별점"
                value={draft.rating}
                onChange={(e) => update("rating", Number(e.target.value))}
              >
                <option value={0}>미평가</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}점
                  </option>
                ))}
              </select>
            </label>
            <label className="journal-check">
              <input
                type="checkbox"
                checked={draft.favorite}
                onChange={(e) => update("favorite", e.target.checked)}
              />
              즐겨찾기
            </label>
          </div>
        </fieldset>
        <fieldset className="journal-editor-section">
          <legend>감상 날짜</legend>
          <div className="form-row">
            <label>
              시작 날짜
              <input
                type="date"
                min="1900-01-01"
                max="2199-12-31"
                disabled={changingStatus}
                value={draft.startDate}
                onChange={(e) => update("startDate", e.target.value)}
              />
            </label>
            <label>
              완료 날짜
              <input
                type="date"
                min={draft.startDate || "1900-01-01"}
                max="2199-12-31"
                disabled={changingStatus || draft.status !== "completed"}
                value={draft.completedDate}
                onChange={(e) => update("completedDate", e.target.value)}
              />
            </label>
          </div>
        </fieldset>
        <fieldset className="journal-editor-section">
          <legend>메모 및 태그</legend>
          <button type="button" onClick={()=>{
            const stamp="[재감상 "+new Date().toLocaleDateString("sv-SE")+"]";
            const memo=[draft.memo,stamp].filter(Boolean).join("\n");
            if(memo.length<=10000)update("memo",memo);else setError("메모 길이 제한을 확인하세요.");
          }}>오늘 재감상 기록 추가</button>
          <label>시리즈 이름
            <input value={tags.split(",").map(x=>x.trim()).find(x=>x.startsWith("시리즈:"))?.slice(4)??""}
              maxLength={50} onChange={e=>{
                const value=e.target.value.replaceAll(",","");
                const other=tags.split(",").map(x=>x.trim()).filter(x=>x&&!x.startsWith("시리즈:"));
                setTags([...other,...(value?["시리즈:"+value]:[])].join(", "));
              }}/>
          </label>
          <label>
            짧은 메모
            <textarea
              maxLength={10000}
              rows={3}
              value={draft.memo}
              onChange={(e) => update("memo", e.target.value)}
            />
          </label>
          <label>
            태그
            <input
              value={tags}
              maxLength={1000}
              placeholder="쉼표로 구분"
              onChange={(e) => setTags(e.target.value)}
            />
          </label>
        </fieldset>
        <details>
          <summary>화수와 진행률</summary>
          {Number.isSafeInteger(total)&&total>0&&watched<=total&&<div>
            <progress max={total} value={watched} aria-label="감상 진행률"/> {watched}/{total}화 · {Math.round(100*watched/total)}%
            <button type="button" disabled={watched===0} onClick={()=>update("episodes",(watched-1)+"/"+total)}>−1화</button>
            <button type="button" disabled={watched>=total} onClick={()=>update("episodes",(watched+1)+"/"+total)}>＋1화</button>
          </div>}
          <small>본편에 전체 화수 또는 진행 화수/전체 화수(예: 3/12)를 입력하세요.</small>
          <div className="form-row">
            {(
              [
                ["episodes", "본편 화수"],
                ["ova", "OVA"],
                ["oad", "OAD"],
                ["sp", "SP"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  maxLength={100}
                  value={draft[key]}
                  onChange={(e) => update(key, e.target.value)}
                />
              </label>
            ))}
          </div>
          <small className="muted">
            OVA·OAD·SP는 본편 화수에 합산하지 않습니다.
          </small>
        </details>
        {entry?.addedAt && (
          <p className="muted">추가 날짜 {journalAddedLabel(entry.addedAt)}</p>
        )}
        {error && (
          <p className="journal-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          {entry && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (confirm(entry?.deleted ? "이 감상 기록을 영구 삭제할까요?":"이 감상 기록을 최근 삭제된 항목으로 이동할까요?")) {
                  try {
                    onDelete();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }
              }}
            >
              {entry?.deleted ? "영구 삭제":"최근 삭제된 항목으로 이동"}
            </button>
          )}
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={changingStatus}>저장</button>
        </footer>
      </form>
    </Modal>
  );
}
