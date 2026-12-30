import test from "node:test";
import assert from "node:assert/strict";
import {
  moveSeries,
  validateCalendarRecord,
  firstMatchingOccurrence,
  validDate,
  addDays,
  addMonths,
  startOfWeek,
  validateEvent,
  occurrences,
  forDay,
  moveEvent,
  dayLayout,
  sameEvent,
} from "../src/lib/calendar.ts";
const event = (patch = {}) => ({
  id: "e",
  title: "일정",
  date: "2026-10-27",
  ...patch,
});
test("civil dates retain leap days and month boundaries independently of DST", () => {
  assert.equal(validDate("2025-02-29"), false);
  assert.equal(validDate("2024-02-29"), true);
  assert.equal(addDays("2024-03-09", 2), "2024-03-11");
  assert.equal(addMonths("2024-01-31", 1), "2024-02-29");
  assert.equal(startOfWeek("2026-10-27"), "2026-10-25");
});
test("all-day end dates are inclusive while timed midnight ends are exclusive", () => {
  const all = event({ endDate: "2026-10-29" });
  const timed = event({
    id: "t",
    allDay: false,
    startTime: "23:00",
    endDate: "2026-10-28",
    endTime: "00:00",
  });
  const items = occurrences([all, timed], "2026-10-27", "2026-10-30");
  assert.equal(forDay(items, "2026-10-27").length, 2);
  assert.equal(forDay(items, "2026-10-28").length, 1);
  assert.equal(forDay(items, "2026-10-29").length, 1);
  assert.equal(forDay(items, "2026-10-30").length, 0);
});
test("daily/weekly intervals and until apply to anchors without enumerating from creation", () => {
  const old = event({
    date: "1900-01-01",
    repeat: { frequency: "daily", interval: 1 },
  });
  assert.equal(occurrences([old], "2199-01-01", "2199-01-07").length, 7);
  const weekly = event({
    repeat: { frequency: "weekly", interval: 2, until: "2026-11-25" },
  });
  assert.deepEqual(
    occurrences([weekly], "2026-10-01", "2026-12-30").map((o) => o.event.date),
    ["2026-10-27", "2026-11-10", "2026-11-24"],
  );
});
test("month ends and leap anniversaries skip nonexistent calendar dates", () => {
  const monthly = event({
    date: "2026-01-31",
    repeat: { frequency: "monthly", interval: 1 },
  });
  assert.deepEqual(
    occurrences([monthly], "2026-02-01", "2026-04-30").map((o) => o.event.date),
    ["2026-03-31"],
  );
  const annual = event({
    date: "2024-02-29",
    repeat: { frequency: "yearly", interval: 1 },
  });
  assert.deepEqual(
    occurrences([annual], "2025-01-01", "2028-12-31").map((o) => o.event.date),
    ["2028-02-29"],
  );
});
test("single-occurrence edits and deletions preserve the base series and include moved-in exceptions", () => {
  const base = event({
    repeat: { frequency: "weekly", interval: 1 },
    exceptions: {
      "2026-11-03": { cancelled: true },
      "2026-11-10": {
        event: { date: "2026-12-01", title: "옮긴 일정", allDay: true },
      },
    },
  });
  const saved = structuredClone(base);
  assert.equal(occurrences([base], "2026-11-01", "2026-11-30").length, 2);
  const moved = occurrences([base], "2026-12-01", "2026-12-01");
  assert.equal(moved.length, 2);
  assert.ok(moved.some((o) => o.originalDate === "2026-11-10"));
  assert.deepEqual(base, saved);
});
test("moves keep overnight duration and overlap columns release at exact end boundaries", () => {
  const timed = event({
    allDay: false,
    startTime: "23:00",
    endDate: "2026-10-28",
    endTime: "01:00",
  });
  assert.deepEqual(moveEvent(timed, "2026-11-01", 1350), {
    ...timed,
    date: "2026-11-01",
    startTime: "22:30",
    endDate: "2026-11-02",
    endTime: "00:30",
  });
  const list = [
    event({ id: "a", allDay: false, startTime: "09:00", endTime: "10:00" }),
    event({ id: "b", allDay: false, startTime: "09:30", endTime: "11:00" }),
    event({ id: "c", allDay: false, startTime: "11:00", endTime: "12:00" }),
  ];
  const layout = dayLayout(
    occurrences(list, "2026-10-27", "2026-10-27"),
    "2026-10-27",
  );
  assert.equal(layout[0].columns, 2);
  assert.equal(layout[1].columns, 2);
  assert.equal(layout[2].columns, 1);
});
test("invalid ranges and remote field types are rejected; snapshot order does not create false conflicts", () => {
  for (const patch of [
    { title: "" },
    { location: 22 },
    { allDay: "yes" },
    { date: "2026-02-30" },
    { allDay: false, startTime: "10:00", endTime: "09:00" },
    { endDate: "2028-01-01" },
  ])
    assert.throws(() => validateEvent(event(patch)));
  assert.throws(() =>
    validateEvent(event(), { frequency: "daily", interval: 0 }),
  );
  assert.ok(
    sameEvent(
      {
        title: "x",
        repeat: { interval: 1, frequency: "daily" },
        endDate: undefined,
      },
      { repeat: { frequency: "daily", interval: 1 }, title: "x" },
    ),
  );
});

test("search finds the next active series occurrence after cancellation of its first date", () => {
  const base = event({
    repeat: { frequency: "weekly", interval: 1 },
    exceptions: { "2026-10-27": { cancelled: true } },
  });
  assert.equal(
    firstMatchingOccurrence(base, "일정").originalDate,
    "2026-11-03",
  );
});

test("whole-series movement applies a delta from the edited occurrence and payloads remain sync-sized", () => {
  const base = event({ allDay: false, startTime: "09:00", endTime: "10:00" });
  const before = {
    ...base,
    date: "2026-11-03",
    endDate: "2026-11-03",
    startTime: "11:00",
    endTime: "12:00",
  };
  const after = { ...before, startTime: "12:00", endTime: "13:00" };
  assert.equal(moveSeries(base, before, after).startTime, "10:00");
  assert.throws(() =>
    validateCalendarRecord(
      event({
        exceptions: Object.fromEntries(
          Array.from({ length: 1001 }, (_, i) => [
            String(i),
            { cancelled: true },
          ]),
        ),
      }),
    ),
  );
  assert.throws(() =>
    validateCalendarRecord(
      event({
        exceptions: {
          "2026-10-27": {
            event: {
              date: "2026-10-27",
              title: "x",
              notes: "a".repeat(700000),
            },
          },
        },
      }),
    ),
  );
});
