import { useState } from "react";
import { Modal } from "../../components/Controls";
import {
  fields,
  validateEvent,
  EVENT_COLORS,
  EVENT_REMINDERS,
  type CalendarEvent,
  type EventFields,
  type Occurrence,
} from "../../lib/calendar";
export type EditScope = "one" | "all";
export function EventEditor({
  selected,
  initial,
  startDeleting = false,
  onSave,
  onDelete,
  onClose,
}: {
  selected?: Occurrence;
  initial?: EventFields;
  startDeleting?: boolean;
  onSave: (
    draft: EventFields,
    repeat: CalendarEvent["repeat"],
    scope: EditScope,
  ) => void;
  onDelete: (scope: EditScope) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => fields(selected?.event ?? initial!)),
    [scope, setScope] = useState<EditScope>(
      selected?.source.repeat ? "one" : "all",
    );
  const [frequency, setFrequency] = useState<string>(
      selected?.source.repeat?.frequency ?? "none",
    ),
    [interval, setInterval] = useState(selected?.source.repeat?.interval ?? 1),
    [until, setUntil] = useState(selected?.source.repeat?.until ?? ""),
    [error, setError] = useState(""),
    [deleting, setDeleting] = useState(startDeleting),
    [dirty, setDirty] = useState(false);
  const patch = (value: Partial<EventFields>) => {
    setDirty(true);
    setDraft((d) => ({ ...d, ...value }));
  };
  const recurring = !!selected?.source.repeat;
  return (
    <Modal
      title={selected ? "일정 편집" : "새 일정"}
      className="calendar-editor"
      onClose={() => {
        if (!dirty || confirm("변경 내용을 버릴까요?")) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const repeat =
              frequency === "none"
                ? undefined
                : {
                    frequency: frequency as NonNullable<
                      CalendarEvent["repeat"]
                    >["frequency"],
                    interval,
                    until: until || undefined,
                  };
            validateEvent(draft, scope === "all" ? repeat : undefined);
            onSave({ ...draft, title: draft.title.trim() }, repeat, scope);
          } catch (error) {
            setError(String(error));
          }
        }}
      >
        {recurring && (
          <label>
            적용 범위
            <select
              aria-label="반복 일정 적용 범위"
              value={scope}
              onChange={(e) => {
                const value = e.target.value as EditScope;
                if (
                  dirty &&
                  !confirm(
                    "범위를 바꾸면 입력 중인 변경 내용이 초기화됩니다. 계속할까요?",
                  )
                )
                  return;
                setFrequency(selected?.source.repeat?.frequency ?? "none");
                setInterval(selected?.source.repeat?.interval ?? 1);
                setUntil(selected?.source.repeat?.until ?? "");
                setScope(value);
                setDraft(
                  fields(value === "all" ? selected!.source : selected!.event),
                );
                setDirty(false);
              }}
            >
              <option value="one">이번 일정만</option>
              <option value="all">전체 반복 일정</option>
            </select>
          </label>
        )}
        <label>
          제목
          <input
            name="title"
            aria-label="제목"
            autoFocus
            required
            maxLength={500}
            value={draft.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <label className="calendar-checkbox">
          <input
            type="checkbox"
            checked={draft.allDay}
            onChange={(e) => patch({ allDay: e.target.checked })}
          />
          종일
        </label>
        <div className="form-row">
          <label>
            시작 날짜
            <input
              type="date"
              name="date"
              aria-label="시작 날짜"
              min="1900-01-01"
              max="2199-12-31"
              required
              value={draft.date}
              onChange={(e) =>
                patch({
                  date: e.target.value,
                  endDate:
                    draft.endDate! < e.target.value
                      ? e.target.value
                      : draft.endDate,
                })
              }
            />
          </label>
          {!draft.allDay && (
            <label>
              시작 시간
              <input
                type="time"
                aria-label="시작 시간"
                required
                value={draft.startTime}
                onChange={(e) => patch({ startTime: e.target.value })}
              />
            </label>
          )}
        </div>
        <div className="form-row">
          <label>
            종료 날짜
            <input
              type="date"
              aria-label="종료 날짜"
              min={draft.date}
              max="2199-12-31"
              required
              value={draft.endDate}
              onChange={(e) => patch({ endDate: e.target.value })}
            />
          </label>
          {!draft.allDay && (
            <label>
              종료 시간
              <input
                type="time"
                aria-label="종료 시간"
                required
                value={draft.endTime}
                onChange={(e) => patch({ endTime: e.target.value })}
              />
            </label>
          )}
        </div>
        {draft.allDay && (
          <p className="calendar-help">종료 날짜도 일정에 포함됩니다.</p>
        )}
        {scope === "all" && (
          <div className="form-row">
            <label>
              반복
              <select
                aria-label="반복"
                value={frequency}
                onChange={(e) => {
                  setDirty(true);
                  setFrequency(e.target.value);
                }}
              >
                <option value="none">안 함</option>
                <option value="daily">매일</option>
                <option value="weekly">매주</option>
                <option value="monthly">매월</option>
                <option value="yearly">매년</option>
              </select>
            </label>
            {frequency !== "none" && (
              <>
                <label>
                  간격
                  <input
                    type="number"
                    aria-label="반복 간격"
                    min={1}
                    max={99}
                    required
                    value={interval}
                    onChange={(e) => {
                      setDirty(true);
                      setInterval(Number(e.target.value));
                    }}
                  />
                </label>
                <label>
                  반복 종료일
                  <input
                    type="date"
                    aria-label="반복 종료일"
                    min={draft.date}
                    max="2199-12-31"
                    value={until}
                    onChange={(e) => {
                      setDirty(true);
                      setUntil(e.target.value);
                    }}
                  />
                </label>
              </>
            )}
          </div>
        )}
        {recurring && scope === "all" && (
          <p className="calendar-help">
            전체 일정의 날짜·시간·반복 규칙을 바꾸면 개별 수정·삭제 내역은
            초기화됩니다.
          </p>
        )}
        <label>
          장소
          <input
            aria-label="장소"
            maxLength={1000}
            value={draft.location}
            onChange={(e) => patch({ location: e.target.value })}
          />
        </label>
        <label>
          메모
          <textarea
            aria-label="일정 메모"
            maxLength={20000}
            rows={3}
            value={draft.notes}
            onChange={(e) => patch({ notes: e.target.value })}
          />
        </label>
        <label>
          색상
          <select
            aria-label="일정 색상"
            value={draft.color}
            onChange={(e) =>
              patch({ color: e.target.value as EventFields["color"] })
            }
          >
            {Object.keys(EVENT_COLORS).map((c, i) => (
              <option key={c} value={c}>
                {["파랑", "초록", "주황", "빨강", "보라", "노랑"][i]}
              </option>
            ))}
          </select>
        </label>
        <label>
          기기 알림
          <select value={draft.reminderMinutes ?? -1} onChange={(e) => patch({ reminderMinutes: Number(e.target.value) })}>
            {EVENT_REMINDERS.map((minutes) => <option key={minutes} value={minutes}>
              {minutes === -1 ? "없음" : minutes === 0 ? "시작 시간" : minutes === 1440 ? "하루 전" : `${minutes}분 전`}
            </option>)}
          </select>
          <small>PC 앱이 실행 중일 때 알립니다. 종일 일정은 자정 기준입니다.</small>
        </label>
        {error && <p role="alert">{error}</p>}
        {deleting && (
          <p role="alert">
            {recurring && scope === "one"
              ? "이번 회차만 삭제합니다."
              : "이 일정을 삭제합니다."}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                try {
                  onDelete(scope);
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              삭제 확인
            </button>
            <button type="button" onClick={() => setDeleting(false)}>
              취소
            </button>
          </p>
        )}
        <footer>
          {selected && (
            <button
              type="button"
              className="secondary"
              onClick={() => setDeleting(true)}
            >
              삭제
            </button>
          )}
          <button className="primary">{selected ? "저장" : "추가"}</button>
        </footer>
      </form>
    </Modal>
  );
}
