import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isJournalEntry,
  journalFields,
  journalChanges,
  journalNumbers,
  journalOrder,
  journalStamp,
  nextJournalTime,
  selectJournal,
} from "../src/lib/journal.ts";
import { encodeCloud, decodeCloud } from "../src/core/desktop-cloud.ts";
const raw = readFileSync(
  new URL("../src/data/journal-initial.json", import.meta.url),
);
const entries = Array.from({length:50},(_,i)=>({
 id:"sample-"+i,title:"작품 "+i,kind:"영화",rating:0,status:"unknown",
 sourceNumber:i+1,orderKey:"0:"+String(i+1).padStart(8,"0"),addedAt:"2026-01-01"
}));
const filter = {
  kind: "",
  status: "",
  favorite: false,
  tag: "",
  query: "",
  sort: "original",
};
test("production package ships without a journal seed",()=>assert.deepEqual(JSON.parse(raw).entries,[]));
test("numbers close deletion gaps, restore positions, remain global through filters and append despite clock rollback", () => {
  const items = entries.slice(0, 7),
    without = items.filter((_, i) => i !== 4),
    numbers = journalNumbers(without);
  assert.equal(numbers.get(items[5].id), 5);
  assert.equal(journalNumbers([...without, items[4]]).get(items[5].id), 6);
  assert.ok(
    selectJournal(without, { ...filter, query: items[5].title }).some(
      (e) => numbers.get(e.id) === 5,
    ),
  );
  assert.deepEqual(
    selectJournal([...items].reverse(), filter).map((e) => e.id),
    items.map((e) => e.id),
  );
  const time = nextJournalTime(
    [{ orderKey: "1:2026-11-05T12:00:00.000Z:abc" }],
    "2026-11-04T10:00:00.000Z",
  );
  assert.equal(time, "2026-11-05T12:00:00.001Z");
  const added = journalStamp(
    { id: "new", ...journalFields(), title: "New" },
    undefined,
    time,
  );
  assert.ok(journalOrder(items.at(-1), added) < 0);
});
test("edits preserve added date, original order, unknown fields and absent legacy dates while changing modified time", () => {
  const old = { ...entries[0], future: { keep: [1, 2] }, memo: "원본" },
    now = "2026-11-05T14:12:13.014Z";
  const next = journalStamp(
    {
      ...old,
      ...journalChanges(journalFields(old), {
        ...journalFields(old),
        memo: "수정",
      }),
      addedAt: now,
      sourceNumber: 999,
    },
    old,
    now,
  );
  for (const key of ["addedAt", "orderKey", "sourceNumber", "future"])
    assert.deepEqual(next[key], old[key]);
  assert.equal(next.updatedAt, now);
  assert.equal(next.memo, "수정");
  const legacy = { id: "legacy", title: "구 기록", kind: "만화", rating: 0 },
    edit = journalStamp({ ...legacy, title: "수정" }, legacy, now);
  assert.equal("addedAt" in edit, false);
  assert.equal("orderKey" in edit, false);
  assert.ok(isJournalEntry(edit));
  const original = entries.find((e) => e.addedAt);
  assert.equal(
    journalStamp({ ...original, title: "편집" }, original, now).addedAt,
    original.addedAt,
  );
});
test("synced malformed metadata is rejected without truncation or coercion", () => {
  for (const patch of [
    { episodes: 3 },
    { ova: null },
    { oad: [] },
    { sp: "a".repeat(101) },
    { memo: "a".repeat(10001) },
    { addedAt: "2026-02-30" },
    { updatedAt: "2026-11-05T25:00:00.000Z" },
    { orderKey: "invalid" },
    { sourceNumber: 0 },
    { sourceNumber: 1.2 },
  ])
    assert.equal(
      isJournalEntry({ ...entries[0], ...patch }),
      false,
      JSON.stringify(patch).slice(0, 100),
    );
});
test("reverse ordering reverses the full original order without changing IDs, numbers or filtered membership", () => {
  const original = entries.slice(0, 50),
    before = JSON.stringify(original),
    numbers = journalNumbers(original);
  const reversed = selectJournal(original, { ...filter, sort: "reverse" });
  assert.deepEqual(
    reversed.map((e) => e.id),
    selectJournal(original, filter)
      .map((e) => e.id)
      .reverse(),
  );
  assert.deepEqual(
    reversed.map((e) => numbers.get(e.id)),
    Array.from({ length: 50 }, (_, i) => 50 - i),
  );
  const kind = original[0].kind;
  assert.deepEqual(
    selectJournal(original, { ...filter, kind, sort: "reverse" }).map(
      (e) => e.id,
    ),
    selectJournal(original, { ...filter, kind })
      .map((e) => e.id)
      .reverse(),
  );
  assert.equal(JSON.stringify(original), before);
});
