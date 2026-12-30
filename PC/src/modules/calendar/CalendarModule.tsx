import {dayStep} from "../../lib/library-controls";
import {readPreference,savePreference} from "../../lib/appearance";
import { memo } from "react";
import type { SearchTarget } from "../../lib/unified-search";
import { occurrence as searchOccurrence } from "../../lib/calendar";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconButton, Menu, Modal, itemMenuPosition, type MenuItem } from "../../components/Controls";
import { collectionStore, useRecordList } from "../../core/data-store";
import { EventEditor, type EditScope } from "./EventEditor";
import {
  sameEvent,
  moveSeries,
  validateCalendarRecord,
  firstMatchingOccurrence,
  today,
  addDays,
  addMonths,
  startOfWeek,
  serial,
  dateOf,
  fields,
  occurrences,
  forDay,
  dayLayout,
  eventBounds,
  isAllDay,
  matchesEvent,
  moveEvent,
  timeOf,
  validateEvent,
  EVENT_COLORS,
  type CalendarEvent,
  type EventFields,
  type Occurrence,
} from "../../lib/calendar";
import "./calendar.css";
const labels = ["일", "월", "화", "수", "목", "금", "토"];
const stamp = (e: EventFields) =>
  isAllDay(e)
    ? "종일"
    : `${e.startTime}–${e.endDate !== e.date ? e.endDate + " " : ""}${e.endTime}`;
const displayDate = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
function CalendarModuleView({
  query = "",
  target,
}: {
  query?: string;
  target?: SearchTarget;
}) {
  const [events] = useRecordList<CalendarEvent>("event");
  const store = collectionStore("event");
  const [date, setDate] = useState(today),
    [view, setView] = useState<"month" | "week" | "day">(()=>{
      const last=readPreference("calendar.view","month");
      return last==="week"||last==="day"?last:"month";
    }),
    [now, setNow] = useState(() => new Date());
  const [editing, setEditing] = useState<{
      selected?: Occurrence;
      initial?: EventFields;
      startDeleting?: boolean;
    } | null>(null),
    [move, setMove] = useState<{ o: Occurrence; event: EventFields } | null>(
      null,
    ),
    [error, setError] = useState("");
  const [copied, setCopied] = useState<EventFields | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; day: string; occurrence?: Occurrence } | null>(null);
  const [feedback, setFeedback] = useState("");
  const drag = useRef<Occurrence | null>(null),
    scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const searchConsumed = useRef(0);
  useEffect(() => {
    if (!target || searchConsumed.current === target.nonce) return;
    const event = events.find((e) => e.id === target.id);
    if (!event) return;
    searchConsumed.current = target.nonce;
    const o = searchOccurrence(event, target.date ?? event.date);
    setDate(o.event.date);
    setEditing({ selected: o });
  }, [target, events]);
  const firstMonth = date.slice(0, 7) + "-01";
  const first =
    view === "month"
      ? startOfWeek(firstMonth)
      : view === "week"
        ? startOfWeek(date)
        : date;
  const count = view === "month" ? 42 : view === "week" ? 7 : 1;
  const days = Array.from({ length: count }, (_, i) => addDays(first, i));
  const items = useMemo(
    () => occurrences(events, first, addDays(first, count - 1)),
    [events, first, count],
  );
  const visible = useMemo(
    () => items.filter((o) => !query.trim() || matchesEvent(o.event, query)),
    [items, query],
  );
  const agenda = forDay(visible, date);
  const searchHits = useMemo(() => {
    if (!query.trim()) return [];
    const hits: Occurrence[] = [];
    for (const event of events) {
      try {
        validateEvent(event, event.repeat);
      } catch {
        continue;
      }
      const base = firstMatchingOccurrence(event, query);
      if (base && matchesEvent(base.event, query)) hits.push(base);
      for (const [original, exception] of Object.entries(
        event.exceptions ?? {},
      )) {
        if (
          !exception.cancelled &&
          exception.event &&
          matchesEvent(exception.event, query)
        ) {
          const item = {
            key: event.id + ":" + original,
            originalDate: original,
            source: event,
            event: exception.event,
          };
          if (!hits.some((h) => h.key === item.key)) hits.push(item);
        }
      }
    }
    return hits.sort((a, b) => a.event.date.localeCompare(b.event.date));
  }, [events, query]);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 8 * 48;
  }, [view, first]);
  function ensureCurrent(o: Occurrence) {
    const current = store.getSnapshot().find((e) => e.id === o.source.id);
    if (!current || !sameEvent(current, o.source))
      throw Error("일정이 다른 곳에서 변경되었습니다. 다시 열어 주세요.");
  }
  function saveEvent(
    draft: EventFields,
    repeat: CalendarEvent["repeat"],
    scope: EditScope,
  ) {
    validateEvent(draft, scope === "all" ? repeat : undefined);
    const selected = editing?.selected;
    if (!selected) {
      const record = { id: crypto.randomUUID(), ...draft, repeat };
      validateCalendarRecord(record);
      store.create(record);
      setEditing(null);
      return;
    }
    change(selected, draft, scope, repeat);
    setEditing(null);
  }
  function change(
    o: Occurrence,
    draft: EventFields,
    scope: EditScope,
    repeat: CalendarEvent["repeat"],
  ) {
    ensureCurrent(o);
    validateEvent(draft, scope === "all" ? repeat : undefined);
    if (scope === "one" && o.source.repeat) {
      const exceptions = {
        ...o.source.exceptions,
        [o.originalDate]: { event: draft },
      };
      if (Object.keys(exceptions).length > 1000)
        throw Error("개별 변경은 일정당 1000회까지 저장할 수 있습니다.");
      validateCalendarRecord({ ...o.source, exceptions });
      store.patch(o.source.id, { exceptions }, o.source);
      return;
    }
    const old = fields(o.source);
    const structural =
      ["date", "endDate", "allDay", "startTime", "endTime"].some(
        (k) =>
          JSON.stringify(old[k as keyof EventFields]) !==
          JSON.stringify(draft[k as keyof EventFields]),
      ) || !sameEvent(repeat, o.source.repeat);
    const changed = Object.fromEntries(
      Object.entries(draft).filter(
        ([key, v]) =>
          JSON.stringify(v) !== JSON.stringify(old[key as keyof EventFields]),
      ),
    );
    const exceptions = structural
      ? {}
      : Object.fromEntries(
          Object.entries(o.source.exceptions ?? {}).map(([key, value]) => [
            key,
            value.event ? { event: { ...value.event, ...changed } } : value,
          ]),
        );
    validateCalendarRecord({ ...o.source, ...draft, repeat, exceptions });
    store.patch(
      o.source.id,
      { ...draft, repeat: repeat ?? null, exceptions },
      o.source,
    );
  }
  function remove(scope: EditScope) {
    const o = editing?.selected;
    if (!o) return;
    ensureCurrent(o);
    if (scope === "one" && o.source.repeat) {
      const exceptions = {
        ...o.source.exceptions,
        [o.originalDate]: { cancelled: true },
      };
      if (Object.keys(exceptions).length > 1000)
        throw Error("개별 변경은 일정당 1000회까지 저장할 수 있습니다.");
      validateCalendarRecord({ ...o.source, exceptions });
      store.patch(o.source.id, { exceptions }, o.source);
    } else store.remove(o.source.id);
    setEditing(null);
  }
  function newEvent(day = date, time?: number) {
    const start = time ?? 540;
    const end = start + 60;
    setEditing({
      initial: {
        date: day,
        endDate:
          time === undefined ? day : addDays(day, Math.floor(end / 1440)),
        title: "",
        allDay: time === undefined,
        startTime: timeOf(start),
        endTime: timeOf(end % 1440),
        color: "blue",
      },
    });
  }
  function drop(day: string, time?: number) {
    const o = drag.current;
    drag.current = null;
    if (!o) return;
    try {
      const draft = moveEvent(o.event, day, time);
      validateEvent(draft);
      if (o.source.repeat) setMove({ o, event: draft });
      else change(o, draft, "all", o.source.repeat);
      setDate(day);
    } catch (e) {
      setError(String(e));
    }
  }
  function copyEvent(o: Occurrence) {
    setCopied(fields(o.event));
    setFeedback(o.source.repeat ? "이 회차를 복사했습니다." : "일정을 복사했습니다.");
  }
  function pasteEvent(day: string) {
    if (!copied) return;
    setDate(day);
    setEditing({ initial: moveEvent(copied, day) });
    setFeedback("");
  }
  function calendarMenuItems(): MenuItem[] {
    if (!menu) return [];
    const o = menu.occurrence;
    if (o) return [
      { label: "일정 편집", action: () => setEditing({ selected: o }) },
      { label: o.source.repeat ? "이 회차 복사" : "일정 복사", shortcut: "Ctrl+C", action: () => copyEvent(o) },
      { label: "일정 복제…", action: () => setEditing({ initial: fields(o.event) }) },
      ...(copied ? [{ label: "이 날짜에 붙여넣기…", shortcut: "Ctrl+V", action: () => pasteEvent(menu.day) }] : []),
      { label: "일정 삭제…", danger: true, separator: true, action: () => setEditing({ selected: o, startDeleting: true }) },
    ];
    return [
      { label: "새 일정", action: () => newEvent(menu.day) },
      ...(copied ? [{ label: "이 날짜에 붙여넣기…", shortcut: "Ctrl+V", action: () => pasteEvent(menu.day) }] : []),
    ];
  }
  function dayMenu(day: string) {
    return (event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) => {
      const position = itemMenuPosition(event);
      if (position) setMenu({ ...position, day });
    };
  }
  function eventButton(o: Occurrence, compact = false) {
    return (
      <button
        key={o.key}
        type="button"
        className={`cal-event ${compact ? "compact" : ""}`}
        style={
          {
            "--event-color": EVENT_COLORS[o.event.color ?? "blue"],
          } as React.CSSProperties
        }
        onContextMenu={(event) => {
          const position = itemMenuPosition(event);
          if (position) setMenu({ ...position, day: o.event.date, occurrence: o });
        }}
        onKeyDown={(event) => {
          const position = itemMenuPosition(event);
          if (position) {
            setMenu({ ...position, day: o.event.date, occurrence: o });
          } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
              event.key.toLowerCase() === "c") {
            event.preventDefault();
            copyEvent(o);
          } else if (event.key === "Delete") {
            event.preventDefault();
            setEditing({ selected: o, startDeleting: true });
          }
        }}
        draggable
        onDragStart={(e) => {
          drag.current = o;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/archive-event", o.key);
        }}
        onDragEnd={() => {
          drag.current = null;
        }}
        onClick={(e) => {
          e.stopPropagation();
          setEditing({ selected: o });
        }}
        aria-label={`일정: ${o.event.title}, ${o.event.date}, ${stamp(o.event)}`}
      >
        <strong>{o.event.title}</strong>
        {!compact && (
          <small>
            {stamp(o.event)}
            {o.source.repeat ? " · 반복" : ""}
            {o.event.location ? " · " + o.event.location : ""}
          </small>
        )}
      </button>
    );
  }
  return (
    <main className="module-pane calendar-module"
      onKeyDown={(event) => {
        if (!copied || editing || move || menu || event.defaultPrevented ||
            !((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
              event.key.toLowerCase() === "v") ||
            (event.target as HTMLElement).closest("input,textarea,select,[contenteditable],dialog")) return;
        event.preventDefault();
        const target = (event.target as HTMLElement).closest<HTMLElement>("[data-date]");
        pasteEvent(target?.dataset.date ?? date);
      }}>
      <header className="module-header">
        <div className="calendar-heading">
          <h1>일정</h1>
          <p>
            {view === "month"
              ? `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월`
              : view === "day"
                ? displayDate(date)
                : `${displayDate(first)} – ${displayDate(addDays(first, 6))}`}
          </p>
          <div className="calendar-navigation" role="group" aria-label="날짜 이동">
          <IconButton
            icon="back"
            label="이전 기간"
            onClick={() =>
              setDate(
                view === "month"
                  ? addMonths(date, -1)
                  : addDays(date, view === "week" ? -7 : -1),
              )
            }
          />
          <button className="secondary" onClick={() => setDate(today())}>
            오늘
          </button>
          <IconButton
            icon="forward"
            label="다음 기간"
            onClick={() =>
              setDate(
                view === "month"
                  ? addMonths(date, 1)
                  : addDays(date, view === "week" ? 7 : 1),
              )
            }
          />
          </div>
        </div>
        <div className="inline-controls module-header-actions" role="group" aria-label="일정 보기와 작업">
          <div className="view-switch" role="group" aria-label="일정 보기">
            {([["day","일"],["week","주"],["month","월"]] as const).map(([id,label])=>
              <button key={id} aria-pressed={view===id} onClick={()=>{
                setView(id);savePreference("calendar.view",id);
              }}>{label}</button>)}
          </div>
          <IconButton
            icon="plus"
            label="일정 추가"
            onClick={() => newEvent()}
          />
        </div>
      </header>
      {error && (
        <p className="calendar-error" role="alert">
          {error}
          <button onClick={() => setError("")}>닫기</button>
        </p>
      )}
      <div className="calendar-content">
        <div className="calendar-primary">
          {view === "month" ? (
            <div className="cal-month" aria-label="월별 일정">
              {labels.map((label) => (
                <div className="cal-weekday" key={label}>
                  {label}
                </div>
              ))}
              {days.map((day) => {
                const entries = forDay(visible, day);
                return (
                  <div
                    key={day}
                    className={`cal-day ${day.slice(0, 7) !== date.slice(0, 7) ? "outside" : ""} ${day === date ? "selected" : ""}`}
                    data-date={day}
                    onContextMenu={dayMenu(day)}
                    onClick={() => setDate(day)}
                    onDoubleClick={(e) => {
                      if (!(e.target as Element).closest(".cal-event"))
                        newEvent(day);
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      drop(day);
                    }}
                  >
                    <button
                      className={`cal-date ${day === today() ? "today" : ""}`}
                      aria-label={day}
                      aria-current={day===today()?"date":undefined}
                      onKeyDown={e=>{
                        const step=dayStep(e.key);
                        if(!step||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey){dayMenu(day)(e);return}
                        e.preventDefault();
                        const next=addDays(day,step);
                        setDate(next);
                        requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(
                          `.cal-day[data-date="${next}"] .cal-date`)?.focus());
                      }}
                      aria-pressed={day === date}
                      onClick={() => setDate(day)}
                    >
                      {Number(day.slice(-2))}
                    </button>
                    <div className="cal-day-events">
                      {entries.slice(0, 3).map((o) => eventButton(o, true))}
                      {entries.length > 3 && (
                        <button
                          className="cal-more"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDate(day);
                          }}
                        >
                          +{entries.length - 3}개 더 보기
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="cal-time-view">
              <div
                className="cal-time-heading"
                style={{
                  gridTemplateColumns: `46px repeat(${count},minmax(0,1fr))`,
                }}
              >
                <div />
                {days.map((day) => (
                  <button
                    key={day}
                    data-date={day}
                    onContextMenu={dayMenu(day)}
                    onKeyDown={dayMenu(day)}
                    onClick={() => setDate(day)}
                    className={day === today() ? "today" : ""}
                  >
                    {labels[new Date(day + "T00:00:00Z").getUTCDay()]}{" "}
                    {Number(day.slice(-2))}
                  </button>
                ))}
                <span className="cal-allday-label">종일</span>
                {days.map((day) => (
                  <div
                    className="cal-allday"
                    key={day}
                    aria-label={`${day} 종일`}
                    onDoubleClick={(e) => {
                      if (!(e.target as Element).closest(".cal-event"))
                        newEvent(day);
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      drop(day);
                    }}
                  >
                    {forDay(visible, day)
                      .filter((o) => isAllDay(o.event))
                      .map((o) => eventButton(o, true))}
                    <button
                      className="cal-add-all"
                      aria-label={`${day} 종일 일정 추가`}
                      onClick={() => newEvent(day)}
                    >
                      +
                    </button>
                  </div>
                ))}
              </div>
              <div className="cal-time-scroll" ref={scroll}>
                <div
                  className="cal-hours"
                  style={{
                    gridTemplateColumns: `46px repeat(${count},minmax(0,1fr))`,
                  }}
                >
                  <div className="cal-hour-labels">
                    {Array.from({ length: 24 }, (_, h) => (
                      <span key={h} style={{ top: h * 48 }}>
                        {String(h).padStart(2, "0")}:00
                      </span>
                    ))}
                  </div>
                  {days.map((day) => (
                    <div
                      key={day}
                      className="cal-hour-column"
                      data-date={day}
                      aria-label={`${day} 시간표`}
                      onContextMenu={dayMenu(day)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const y =
                          e.clientY -
                          e.currentTarget.getBoundingClientRect().top;
                        drop(
                          day,
                          Math.max(
                            0,
                            Math.min(1425, Math.round((y / 48) * 4) * 15),
                          ),
                        );
                      }}
                      onDoubleClick={(e) => {
                        if ((e.target as Element).closest(".cal-event")) return;
                        const y =
                          e.clientY -
                          e.currentTarget.getBoundingClientRect().top;
                        newEvent(
                          day,
                          Math.max(
                            0,
                            Math.min(1425, Math.floor((y / 48) * 4) * 15),
                          ),
                        );
                      }}
                    >
                      {day === today() && (
                        <div
                          className="cal-now"
                          style={{
                            top: (now.getHours() * 60 + now.getMinutes()) * 0.8,
                          }}
                        />
                      )}
                      {dayLayout(visible, day).map(
                        ({ o, start, end, column, columns }) => (
                          <div
                            className="cal-time-event"
                            key={o.key}
                            style={{
                              top: start * 0.8,
                              height: Math.max(12, (end - start) * 0.8),
                              left: `${(column / columns) * 100}%`,
                              width: `${100 / columns}%`,
                            }}
                          >
                            {eventButton(o)}
                          </div>
                        ),
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        <aside className="agenda">
          <h2>{query.trim() ? "검색 결과" : displayDate(date)}</h2>
          <button className="secondary" onClick={() => newEvent()}>
            일정 추가
          </button>
          {(query.trim() ? searchHits : agenda).map((o) => (
            <div className="agenda-item" key={o.key}>
              {query.trim() && <small>{o.event.date}</small>}
              {eventButton(o)}
            </div>
          ))}
          {!(query.trim() ? searchHits : agenda).length && (
            <p className="muted">
              {query.trim()
                ? "검색 결과가 없습니다."
                : "등록된 일정이 없습니다."}
            </p>
          )}
          <p className="calendar-help">
            기기 현지 시간 기준
            <br />
            일정을 열어 편집하거나 다른 날짜·시간으로 드래그하세요.
          </p>
        </aside>
      </div>
      {feedback && <p className="calendar-help" role="status">{feedback}</p>}
      {menu && <Menu restoreFocus x={menu.x} y={menu.y} items={calendarMenuItems()} onClose={() => setMenu(null)} />}
      {editing && (
        <EventEditor
          key={`${editing.selected?.key ?? "new"}:${!!editing.startDeleting}`}
          {...editing}
          onClose={() => setEditing(null)}
          onSave={saveEvent}
          onDelete={remove}
        />
      )}
      {move && (
        <Modal title="반복 일정 이동" onClose={() => setMove(null)}>
          <p>이번 일정만 옮길까요, 전체 반복 일정을 옮길까요?</p>
          <p className="calendar-help">
            전체 이동은 개별 수정·삭제 내역을 초기화합니다.
          </p>
          <div className="form-row">
            <button
              className="secondary"
              onClick={() => {
                try {
                  change(move.o, move.event, "one", move.o.source.repeat);
                  setMove(null);
                } catch (e) {
                  setError(String(e));
                  setMove(null);
                }
              }}
            >
              이번 일정만
            </button>
            <button
              className="primary"
              onClick={() => {
                try {
                  const draft = moveSeries(
                    move.o.source,
                    move.o.event,
                    move.event,
                  );
                  change(move.o, draft, "all", move.o.source.repeat);
                  setMove(null);
                } catch (e) {
                  setError(String(e));
                  setMove(null);
                }
              }}
            >
              전체 반복 일정
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

export const CalendarModule = memo(CalendarModuleView);
