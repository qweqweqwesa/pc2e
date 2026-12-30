export const EVENT_COLORS = {
  blue: "#0a84ff",
  green: "#30d158",
  orange: "#ff9f0a",
  red: "#ff453a",
  purple: "#bf5af2",
  yellow: "#ffd60a",
};
export const EVENT_REMINDERS = [-1, 0, 5, 10, 30, 60, 1440] as const;
export interface EventFields {
  date: string;
  title: string;
  endDate?: string;
  allDay?: boolean;
  startTime?: string;
  endTime?: string;
  location?: string;
  reminderMinutes?: number;
  notes?: string;
  color?: keyof typeof EVENT_COLORS;
}
export interface CalendarEvent extends EventFields {
  id: string;
  repeat?: {
    frequency: "daily" | "weekly" | "monthly" | "yearly";
    interval: number;
    until?: string;
  };
  exceptions?: Record<string, { cancelled?: boolean; event?: EventFields }>;
}
export interface Occurrence {
  key: string;
  originalDate: string;
  source: CalendarEvent;
  event: EventFields;
}
const DAY = 86400000;
export function validDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return (
    Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === s &&
    s >= "1900-01-01" &&
    s <= "2199-12-31"
  );
}
export function serial(date: string) {
  return Math.floor(Date.parse(date + "T00:00:00Z") / DAY);
}
export function dateOf(day: number) {
  return new Date(day * DAY).toISOString().slice(0, 10);
}
export const addDays = (date: string, n: number) => dateOf(serial(date) + n);
export function utcCalendarDay(timestamp: string): string | undefined {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : undefined;
}
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function startOfWeek(date: string) {
  return addDays(date, -new Date(date + "T00:00:00Z").getUTCDay());
}
export function addMonths(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}
export function minutes(time: string | undefined) {
  if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}
export function timeOf(value: number) {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}
export const isAllDay = (event: EventFields) => event.allDay !== false;
export function fields(event: EventFields): EventFields {
  return {
    date: event.date,
    title: event.title,
    endDate: event.endDate ?? event.date,
    allDay: isAllDay(event),
    startTime: event.startTime ?? "09:00",
    endTime: event.endTime ?? "10:00",
    location: event.location ?? "",
    reminderMinutes: event.reminderMinutes ?? -1,
    notes: event.notes ?? "",
    color: event.color ?? "blue",
  };
}
export function eventBounds(e: EventFields): [number, number] {
  const start =
    serial(e.date) * 1440 + (isAllDay(e) ? 0 : minutes(e.startTime));
  const end =
    serial(e.endDate ?? e.date) * 1440 +
    (isAllDay(e) ? 1440 : minutes(e.endTime));
  return [start, end];
}
export function validateEvent(
  e: EventFields,
  repeat?: CalendarEvent["repeat"],
) {
  if (!validDate(e.date) || !validDate(e.endDate ?? e.date))
    throw Error("올바른 시작·종료 날짜를 입력하세요.");
  if (
    typeof e.title !== "string" ||
    (e.location !== undefined && typeof e.location !== "string") ||
    (e.notes !== undefined && typeof e.notes !== "string") ||
    (e.allDay !== undefined && typeof e.allDay !== "boolean") ||
    !e.title.trim() ||
    e.title.length > 500 ||
    (e.location?.length ?? 0) > 1000 ||
    (e.notes?.length ?? 0) > 20000
  )
    throw Error("제목과 입력 길이를 확인하세요.");
  if (e.reminderMinutes !== undefined && !EVENT_REMINDERS.some((value) => value === e.reminderMinutes))
    throw Error("일정 알림 시간을 확인하세요.");
  if (e.color && !Object.hasOwn(EVENT_COLORS, e.color))
    throw Error("일정 색상을 확인하세요.");
  const [start, end] = eventBounds(e);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    end - start > 366 * 1440
  )
    throw Error("종료는 시작보다 늦어야 하며 기간은 366일 이하여야 합니다.");
  if (repeat) {
    if (
      !["daily", "weekly", "monthly", "yearly"].includes(repeat.frequency) ||
      !Number.isInteger(repeat.interval) ||
      repeat.interval < 1 ||
      repeat.interval > 99
    )
      throw Error("반복 간격을 확인하세요.");
    if (repeat.until && (!validDate(repeat.until) || repeat.until < e.date))
      throw Error("반복 종료일은 시작일 이후여야 합니다.");
  }
}
function repeatsOn(e: CalendarEvent, date: string) {
  if (date < e.date) return false;
  const r = e.repeat;
  if (!r) return date === e.date;
  if (r.until && date > r.until) return false;
  const diff = serial(date) - serial(e.date);
  const [y, m, d] = date.split("-").map(Number),
    [sy, sm, sd] = e.date.split("-").map(Number);
  switch (r.frequency) {
    case "daily":
      return diff % r.interval === 0;
    case "weekly":
      return diff % (7 * r.interval) === 0;
    case "monthly":
      return d === sd && ((y - sy) * 12 + m - sm) % r.interval === 0;
    case "yearly":
      return m === sm && d === sd && (y - sy) % r.interval === 0;
  }
}
export function occurrence(
  base: CalendarEvent,
  originalDate: string,
): Occurrence {
  const shifted = {
    ...fields(base),
    date: originalDate,
    endDate: addDays(
      base.endDate ?? base.date,
      serial(originalDate) - serial(base.date),
    ),
  };
  return {
    key: base.id + ":" + originalDate,
    originalDate,
    source: base,
    event: base.exceptions?.[originalDate]?.event ?? shifted,
  };
}
export function occurrences(
  events: CalendarEvent[],
  from: string,
  to: string,
): Occurrence[] {
  const output: Occurrence[] = [];
  const low = serial(from) * 1440,
    high = (serial(to) + 1) * 1440;
  for (const base of events) {
    try {
      validateEvent(base, base.repeat);
    } catch {
      continue;
    }
    const span = serial(base.endDate ?? base.date) - serial(base.date);
    const first = Math.max(serial(base.date), serial(from) - span),
      last = serial(to);
    const seen = new Set<string>();
    const add = (original: string) => {
      if (seen.has(original) || base.exceptions?.[original]?.cancelled) return;
      seen.add(original);
      const o = occurrence(base, original);
      try {
        validateEvent(o.event);
      } catch {
        return;
      }
      const [a, b] = eventBounds(o.event);
      if (a < high && b > low) output.push(o);
    };
    for (let day = first; day <= last; day++) {
      const date = dateOf(day);
      if (repeatsOn(base, date)) add(date);
    }
    for (const original of Object.keys(base.exceptions ?? {})) {
      if (validDate(original) && repeatsOn(base, original)) add(original);
    }
  }
  return output.sort(
    (a, b) =>
      eventBounds(a.event)[0] - eventBounds(b.event)[0] ||
      a.event.title.localeCompare(b.event.title, "ko"),
  );
}
export function forDay(items: Occurrence[], date: string) {
  const from = serial(date) * 1440;
  return items.filter((o) => {
    const [a, b] = eventBounds(o.event);
    return a < from + 1440 && b > from;
  });
}
export function moveEvent(
  e: EventFields,
  date: string,
  startMinutes?: number,
): EventFields {
  const shift = serial(date) - serial(e.date);
  if (startMinutes === undefined || isAllDay(e))
    return { ...e, date, endDate: addDays(e.endDate ?? e.date, shift) };
  const [a, b] = eventBounds(e),
    duration = b - a,
    end = serial(date) * 1440 + startMinutes + duration;
  return {
    ...e,
    date,
    startTime: timeOf(startMinutes),
    endDate: dateOf(Math.floor(end / 1440)),
    endTime: timeOf(end % 1440),
  };
}
export function dayLayout(items: Occurrence[], date: string) {
  const start = serial(date) * 1440;
  const segments = forDay(items, date)
    .filter((o) => !isAllDay(o.event))
    .map((o) => {
      const [a, b] = eventBounds(o.event);
      return {
        o,
        start: Math.max(0, a - start),
        end: Math.min(1440, b - start),
        column: 0,
        columns: 1,
      };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let group: typeof segments = [];
  let ends: number[] = [];
  let groupEnd = -1;
  const finish = () => {
    for (const item of group) item.columns = Math.max(1, ends.length);
  };
  for (const segment of segments) {
    if (segment.start >= groupEnd) {
      finish();
      group = [];
      ends = [];
      groupEnd = -1;
    }
    let column = ends.findIndex((end) => end <= segment.start);
    if (column < 0) column = ends.length;
    ends[column] = segment.end;
    segment.column = column;
    group.push(segment);
    groupEnd = Math.max(groupEnd, segment.end);
  }
  finish();
  return segments;
}
export function matchesEvent(event: EventFields, query: string) {
  const q = query.trim().toLocaleLowerCase();
  return [event.title, event.location, event.notes].some((v) =>
    v?.toLocaleLowerCase().includes(q),
  );
}

export function sameEvent(a: unknown, b: unknown): boolean {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([, v]) => v !== undefined)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, v]) => [k, stable(v)]),
          )
        : v;
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
}
// Search returns one representative for a series and separately lists edited exceptions.
export function firstMatchingOccurrence(
  base: CalendarEvent,
  query: string,
): Occurrence | undefined {
  if (!matchesEvent(base, query)) return;
  const [year, month, day] = base.date.split("-").map(Number),
    r = base.repeat;
  const limit = 4 * (Object.keys(base.exceptions ?? {}).length + 1) + 8;
  for (let i = 0; i < limit; i++) {
    if (i && !r) break;
    let date = base.date;
    if (r?.frequency === "daily" || r?.frequency === "weekly")
      date = addDays(
        base.date,
        i * r.interval * (r.frequency === "weekly" ? 7 : 1),
      );
    else if (r?.frequency === "monthly") {
      const target = new Date(Date.UTC(year, month - 1 + i * r.interval, 1));
      if (target.getUTCFullYear() > 2199) break;
      date = `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    } else if (r?.frequency === "yearly")
      date = `${year + i * r.interval}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (date > "2199-12-31" || (r?.until && date > r.until)) break;
    if (!validDate(date) || base.exceptions?.[date]?.cancelled) continue;
    const result = occurrence(base, date);
    if (matchesEvent(result.event, query)) return result;
  }
}
export function moveSeries(
  base: CalendarEvent,
  before: EventFields,
  after: EventFields,
): EventFields {
  if (isAllDay(base))
    return moveEvent(
      fields(base),
      addDays(base.date, serial(after.date) - serial(before.date)),
    );
  const delta = eventBounds(after)[0] - eventBounds(before)[0],
    start = eventBounds(base)[0] + delta;
  return moveEvent(
    fields(base),
    dateOf(Math.floor(start / 1440)),
    ((start % 1440) + 1440) % 1440,
  );
}
export function validateCalendarRecord(event: CalendarEvent) {
  validateEvent(event, event.repeat);
  if (Object.keys(event.exceptions ?? {}).length > 1000)
    throw Error("개별 변경은 일정당 1000회까지 저장할 수 있습니다.");
  if (new TextEncoder().encode(JSON.stringify(event)).byteLength > 700000)
    throw Error(
      "일정 정보가 너무 큽니다. 반복 일정을 나누거나 메모를 줄여 주세요.",
    );
}


export function calendarReminders(events: CalendarEvent[], from: string, to: string) {
  return occurrences(events, from, to).flatMap(({ key, event }) => {
    const lead = event.reminderMinutes ?? -1;
    if (lead < 0) return [];
    const start = new Date(`${event.date}T${isAllDay(event) ? "00:00" : event.startTime ?? "09:00"}:00`).getTime();
    return Number.isFinite(start) ? [{ key, at: start - lead * 60_000, title: event.title }] : [];
  });
}
