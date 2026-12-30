import test from "node:test";
import assert from "node:assert/strict";
import {
  journalFields,
  journalStatusFields,
  journalChanges,
  journalDate,
  parseJournalTags,
  validateJournal,
  selectJournal,
  journalStats,
} from "../src/lib/journal.ts";
const e = (id, patch = {}) => ({ id, ...journalFields(), title: id, ...patch });
test("legacy review stays outside editable fields, and unknown completion is not inferred", () => {
  const old = {
    id: "old",
    title: "기존",
    kind: "책",
    rating: 5,
    review: "보존할 글",
  };
  const f = journalFields(old);
  assert.equal(f.status, "unknown");
  assert.equal("review" in f, false);
  const merged = { ...old, ...journalChanges(f, { ...f, title: "새 이름" }) };
  assert.equal(merged.review, old.review);
  assert.equal(merged.title, "새 이름");
  assert.equal(journalStats([old], 2026).total, 0);
});
test("civil dates reject normalized invalid dates and completion cannot precede start", () => {
  assert.equal(journalDate("2024-02-29"), true);
  assert.equal(journalDate("2025-02-29"), false);
  assert.equal(journalDate("2026-04-31"), false);
  assert.throws(() =>
    validateJournal({
      ...journalFields(),
      title: "x",
      status: "completed",
      startDate: "2026-10-28",
      completedDate: "2026-10-27",
    }),
  );
  assert.throws(() =>
    validateJournal({
      ...journalFields(),
      title: "x",
      completedDate: "2026-10-27",
    }),
  );
  assert.doesNotThrow(() =>
    validateJournal({ ...journalFields(), title: "x", status: "completed" }),
  );
});
test("tags are deduplicated and validation bounds covers and ratings", () => {
  assert.deepEqual(parseJournalTags(" #소설,소설， 한국 , ,#문학"), [
    "소설",
    "한국",
    "문학",
  ]);
  for (const patch of [
    { title: " " },
    { rating: 6 },
    { rating: 1.2 },
    { status: "fake" },
    { tags: ["a".repeat(41)] },
    { artwork: "https://host/cover.jpg" },
    { artwork: "data:image/jpeg;base64," + "A".repeat(350000) },
  ])
    assert.throws(() =>
      validateJournal({ ...journalFields(), title: "x", ...patch }),
    );
});
test("search combines title creator kind tags, excludes old essays and intersects filters", () => {
  const entries = [
    e("a", {
      title: "달의 책",
      kind: "책",
      creator: "김작가",
      tags: ["소설"],
      favorite: true,
      status: "completed",
      review: "비밀감상",
    }),
    e("b", { title: "달 영화", kind: "영화", status: "active" }),
  ];
  const f = {
    kind: "",
    status: "",
    favorite: false,
    tag: "",
    query: "",
    sort: "title",
  };
  assert.equal(
    selectJournal(entries, { ...f, query: "달 김작가 소설" })[0].id,
    "a",
  );
  assert.equal(selectJournal(entries, { ...f, query: "비밀감상" }).length, 0);
  assert.equal(
    selectJournal(entries, { ...f, kind: "책", status: "active" }).length,
    0,
  );
  assert.equal(
    selectJournal(entries, { ...f, tag: "소설", favorite: true }).length,
    1,
  );
});
test("statistics count dated completions once and exclude unrated items from average", () => {
  const entries = [
    e("a", {
      status: "completed",
      completedDate: "2026-01-01",
      rating: 4,
      kind: "책",
    }),
    e("b", { status: "completed", completedDate: "2026-12-31", rating: 0 }),
    e("c", { status: "active", startDate: "2026-01-01" }),
    e("d", { status: "completed", completedDate: "2025-01-01", rating: 1 }),
    e("e", { status: "completed" }),
    e("f", { status: "completed", completedDate: "2026-02-30" }),
  ];
  const s = journalStats(entries, 2026);
  assert.equal(s.total, 2);
  assert.equal(s.average, 4);
  assert.equal(s.months[0], 1);
  assert.equal(s.months[11], 1);
  assert.equal(
    s.months.reduce((a, b) => a + b, 0),
    2,
  );
  assert.equal(s.kinds.find((k) => k.kind === "책").count, 1);
  assert.equal(journalStats([], 2026).average, null);
});

test("cloud accepts current records without reviews and legacy records without rewriting, rejects malformed new fields", async () => {
  const { encodeCloud, decodeCloud } =
    await import("../src/core/desktop-cloud.ts");
  const legacy = {
    id: "old",
    title: "예전",
    kind: "책",
    rating: 3,
    review: "보존",
  };
  for (const data of [
    legacy,
    e("new", {
      status: "completed",
      completedDate: "2026-10-27",
      artwork: "data:image/jpeg;base64,AAAA",
    }),
  ]) {
    const envelope = encodeCloud({
      kind: "journal",
      id: data.id,
      data,
      revision: 0,
      baseVersion: "",
      version: "11111111-1111-4111-8111-111111111111",
      deleted: false,
    });
    assert.deepEqual(decodeCloud("journal_" + data.id, envelope).data, data);
  }
  for (const patch of [
    { tags: "text" },
    { tags: [null] },
    { favorite: "yes" },
    { status: "bad" },
    { rating: 6 },
    { creator: 9 },
  ])
    assert.throws(() =>
      encodeCloud({
        kind: "journal",
        id: "new",
        data: e("new", patch),
        revision: 0,
        baseVersion: "",
        version: "11111111-1111-4111-8111-111111111111",
        deleted: false,
      }),
    );
});

test("completing a journal records the local date without overwriting a date or predating its start", () => {
  const day = "2026-11-09";
  const open = {...journalFields(), status:"active"};
  assert.deepEqual(journalStatusFields(open, "completed", day), {status:"completed", completedDate:day});
  assert.equal(journalStatusFields({...open, startDate:"2026-11-10"}, "completed", day).completedDate, "");
  assert.equal(journalStatusFields({...open, completedDate:"2026-11-08"}, "completed", day).completedDate, "2026-11-08");
  assert.equal(journalStatusFields({...open, status:"completed"}, "completed", day).completedDate, "");
  assert.equal(journalStatusFields({...open, completedDate:day}, "active", day).completedDate, "");
});

test("journal search folds accents and equal normalized titles sort by stable ID", () => {
  const entries=[e("b",{title:"Café",rating:4}),e("a",{title:"ＣＡＦＥ",rating:4})];
  const filter={query:"cafe",kind:"",status:"",favorite:false,tag:"",sort:"rating"};
  for (const sort of ["rating","title","date"])
    assert.deepEqual(selectJournal(entries,{...filter,sort}).map(({id})=>id), ["a","b"]);
});
