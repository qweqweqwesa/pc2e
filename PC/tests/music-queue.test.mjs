import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyPlayback,
  restorePlayback,
  queueNext,
  shuffleEntries,
  moveEntry,
} from "../src/lib/music-queue.ts";
const entries = ["a", "b", "c"].map((trackId, i) => ({
  id: String(i),
  trackId,
}));
test("queue follows explicit order, single repeat only on ended, and stops without wrapping", () => {
  const s = { ...emptyPlayback(), entries, index: 1 };
  assert.deepEqual(queueNext(s, 1), { index: 2, stop: false });
  assert.deepEqual(queueNext({ ...s, index: 2 }, 1, true), {
    index: 2,
    stop: true,
  });
  assert.deepEqual(queueNext({ ...s, index: 2, repeat: "all" }, 1, true), {
    index: 0,
    stop: false,
  });
  assert.deepEqual(queueNext({ ...s, index: 0, repeat: "all" }, -1), {
    index: 2,
    stop: false,
  });
  assert.equal(queueNext({ ...s, index: 0, repeat: "off" }, -1).stop, true);
  assert.deepEqual(queueNext({ ...s, repeat: "one" }, 1, true), {
    index: 1,
    stop: false,
  });
  assert.deepEqual(queueNext({ ...s, repeat: "one" }, 1, false), {
    index: 2,
    stop: false,
  });
  assert.equal(queueNext(emptyPlayback(), 1).stop, true);
});
test("shuffle visits each occurrence once; queue changes do not mutate original", () => {
  const shuffled = shuffleEntries(entries, () => 0);
  assert.equal(new Set(shuffled.map((e) => e.id)).size, 3);
  assert.deepEqual(
    entries.map((e) => e.trackId),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    moveEntry(entries, 2, 1).map((e) => e.trackId),
    ["a", "c", "b"],
  );
  assert.equal(moveEntry(entries, 9, 0), entries);
  assert.equal(moveEntry(entries, NaN, 1), entries);
  assert.equal(moveEntry(entries, 1, 0.5), entries);
});
test("restore discards missing files and duplicate entry ids while retaining current occurrence and safe preferences", () => {
  const result = restorePlayback(
    {
      ...emptyPlayback(),
      entries: [{ id: "bad", trackId: "missing" }, ...entries, entries[1]],
      index: 2,
      position: 25,
      volume: 9,
      repeat: "one",
    },
    new Set(["a", "b", "c"]),
  );
  assert.equal(result.index, 1);
  assert.equal(result.entries[result.index].trackId, "b");
  assert.equal(result.position, 25);
  assert.equal(result.entries.length, 3);
  assert.equal(result.volume, 1);
  assert.equal(
    restorePlayback({ ...result, position: NaN, repeat: "bad" }, new Set(["a"]))
      .position,
    0,
  );
  assert.equal(restorePlayback(null, new Set()).entries.length, 0);
});
test("large queues retain the selected occurrence, position and shuffle order", () => {
  const large = Array.from({ length: 10004 }, (_, index) => ({
    id: String(index),
    trackId: "a",
  }));
  const result = restorePlayback({
    ...emptyPlayback(),
    entries: large,
    shuffleOrder: large.map((entry) => entry.id).reverse(),
    index: 10002,
    position: 12.5,
  }, new Set(["a"]));
  assert.equal(result.entries.length, large.length);
  assert.equal(result.entries[result.index].id, "10002");
  assert.equal(result.position, 12.5);
  assert.equal(result.shuffleOrder.length, large.length);
});
test("restoring a queue with a deleted current track selects its neighbor at zero", () => {
  const result = restorePlayback({ ...emptyPlayback(), entries, index: 1, position: 25 }, new Set(["a", "c"]));
  assert.equal(result.entries[result.index].trackId, "c");
  assert.equal(result.position, 0);
});
