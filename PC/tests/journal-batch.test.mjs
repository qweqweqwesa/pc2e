import test from "node:test";
import assert from "node:assert/strict";
import { journalFields } from "../src/lib/journal.ts";
import {
  journalDuplicateKey,
  journalDuplicates,
  journalDuplicateIds,
  parseJournalBatch,
  inspectJournalBatch,
} from "../src/lib/journal-batch.ts";
const entry = (id, title, kind = "책") => ({
  id,
  ...journalFields(),
  title,
  kind,
});
test("duplicate keys ignore both Unicode line separators and BOM whitespace", () => {
  const original = entry("first", "가나");
  const candidates = [entry("nel", "가\u0085나"), entry("bom", "가\uFEFF나"), entry("punctuation", "가-나")];
  assert.deepEqual(journalDuplicates(candidates, original).map(({ id }) => id), ["nel", "bom"]);
});

test("trashed journals do not trigger save, duplicate filters or batch warnings", () => {
  const live = entry("live", "같은 작품");
  const trash = { ...entry("trash", "같은작품"), deleted: true };
  assert.deepEqual(journalDuplicates([live, trash], live, "live"), []);
  assert.deepEqual([...journalDuplicateIds([live, trash])], []);
  const rows = parseJournalBatch("같은작품", { ...journalFields(), kind: "책" });
  assert.equal(inspectJournalBatch(rows, [trash])[0].duplicate, false);
  assert.equal(inspectJournalBatch(rows, [live, trash])[0].duplicate, true);
});

test("duplicate candidates normalize Unicode, whitespace and case but retain punctuation and media kind", () => {
  assert.equal(
    journalDuplicateKey(entry("a", "ＡＢＣ　책")),
    journalDuplicateKey(entry("b", "abc책")),
  );
  assert.equal(
    journalDuplicateKey(entry("a", "Cafe\u0301")),
    journalDuplicateKey(entry("b", "Café")),
  );
  assert.notEqual(
    journalDuplicateKey(entry("a", "작품1")),
    journalDuplicateKey(entry("b", "작품2")),
  );
  assert.notEqual(
    journalDuplicateKey(entry("a", "A-B")),
    journalDuplicateKey(entry("b", "AB")),
  );
  assert.notEqual(
    journalDuplicateKey(entry("a", "동명", "책")),
    journalDuplicateKey(entry("b", "동명", "영화")),
  );
});
test("self edits are excluded and an existing library scan flags both members without deleting anything", () => {
  const entries = [
    entry("a", "같은 책"),
    entry("b", "같은책"),
    entry("c", "다른 책"),
  ];
  assert.deepEqual([...journalDuplicateIds(entries)], ["a", "b"]);
  assert.deepEqual(
    journalDuplicates(entries, entries[0], "a").map((e) => e.id),
    ["b"],
  );
  assert.deepEqual(journalDuplicates(entries, { title: " ", kind: "책" }), []);
  assert.equal(entries.length, 3);
});
test("batch parses CRLF, blank lines and spreadsheet two-column text while preserving line numbers", () => {
  const rows = parseJournalBatch("  책 하나\t작가 한 명\r\n\r\n책 둘\r책 셋", {
    ...journalFields(),
    kind: "책",
    status: "active",
  });
  assert.deepEqual(
    rows.map((r) => r.line),
    [1, 3, 4],
  );
  assert.equal(rows[0].fields.creator, "작가 한 명");
  assert.equal(rows[1].fields.creator, "");
  assert.equal(rows[2].fields.status, "active");
  assert.equal(
    rows.every((r) => !r.error),
    true,
  );
  assert.equal(
    rows.some((r) => "review" in r.fields),
    false,
  );
});
test("batch bounds and row errors do not silently truncate records", () => {
  assert.throws(() => parseJournalBatch(" \n ", journalFields()));
  assert.throws(() => parseJournalBatch("x\n".repeat(201), journalFields()));
  assert.throws(() => parseJournalBatch("x".repeat(100001), journalFields()));
  assert.equal(
    parseJournalBatch("x\n".repeat(200), journalFields()).length,
    200,
  );
  const rows = parseJournalBatch("x\ty\tz\n\t작가\n정상", journalFields());
  assert.ok(rows[0].error);
  assert.ok(rows[1].error);
  assert.equal(rows[2].error, "");
  assert.ok(
    parseJournalBatch("x", {
      ...journalFields(),
      status: "completed",
      startDate: "2026-10-28",
      completedDate: "2026-10-27",
    })[0].error,
  );
});
test("preview detects library and input duplicates, ignores invalid representatives, and signature changes on late duplicate", () => {
  const rows = parseJournalBatch("기존\n신규\n신 규\n문제\tx\ty\n문제", {
    ...journalFields(),
    kind: "책",
  });
  const inspected = inspectJournalBatch(rows, [entry("existing", "기존")]);
  assert.equal(inspected[0].duplicate, true);
  assert.equal(inspected[1].duplicate, false);
  assert.equal(inspected[2].inputMatches[0].line, 2);
  assert.equal(inspected[4].duplicate, false);
  assert.notEqual(
    inspected[1].signature,
    inspectJournalBatch(rows, [entry("late", "신규")])[1].signature,
  );
  assert.equal(inspected[1].fields.title, "신규");
});
