import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultSmart,
  validSmart,
  smartTracks,
  playStatistics,
} from "../src/lib/smart-playlist.ts";
const now = Date.parse("2026-10-28T00:00:00Z");
const tracks = [
  {
    id: "a",
    name: "A",
    album: "Jazz",
    artist: "도쿄",
    favorite: true,
    addedAt: "2026-10-27T00:00:00Z",
  },
  {
    id: "b",
    name: "B",
    album: "Rock",
    artist: "서울",
    addedAt: "2026-09-01T00:00:00Z",
  },
  {
    id: "c",
    name: "C",
    album: "Jazz",
    artist: "도쿄",
    favorite: true,
    removedAt: "removed",
  },
];
test("all/any rules and favorite changes are evaluated from current tracks", () => {
  const s = defaultSmart();
  assert.deepEqual(
    smartTracks(tracks, s, {}, now).map((t) => t.id),
    ["a"],
  );
  s.rules.push({ field: "album", op: "is", value: "Rock" });
  assert.equal(smartTracks(tracks, s, {}, now).length, 0);
  s.match = "any";
  assert.deepEqual(
    smartTracks(tracks, s, {}, now).map((t) => t.id),
    ["a", "b"],
  );
  assert.equal(
    smartTracks([{ ...tracks[0], favorite: false }], defaultSmart(), {}, now)
      .length,
    0,
  );
});
test("rolling dates exclude missing/future dates and boundary updates without rewriting rules", () => {
  const s = {
    ...defaultSmart(),
    rules: [{ field: "addedDays", op: "less", value: "30" }],
  };
  assert.deepEqual(
    smartTracks(tracks, s, {}, now).map((t) => t.id),
    ["a"],
  );
  assert.equal(smartTracks(tracks, s, {}, now + 31 * 86400000).length, 0);
  assert.equal(
    smartTracks([{ ...tracks[0], addedAt: "2099-01-01" }], s, {}, now).length,
    0,
  );
});
test("starts and latest timestamps ignore player state and malformed records", () => {
  const stats = playStatistics([
    { id: "state" },
    { trackId: "a", playedAt: "2026-10-20T00:00:00Z" },
    { trackId: "a", playedAt: "2026-10-27T00:00:00Z" },
    { trackId: "b", playedAt: "bad" },
  ]);
  assert.equal(stats.a.count, 2);
  assert.equal(stats.a.lastPlayed, "2026-10-27T00:00:00Z");
  const s = {
    ...defaultSmart(),
    rules: [{ field: "plays", op: "is", value: "0" }],
  };
  assert.deepEqual(
    smartTracks(tracks, s, stats, now).map((t) => t.id),
    ["b"],
  );
});
test("sort and limit are deterministic and membership is never stored as static track IDs", () => {
  const s = {
    ...defaultSmart(),
    rules: [{ field: "plays", op: "less", value: "10" }],
    sort: "plays",
    descending: true,
    limit: 1,
  };
  assert.equal(
    smartTracks(tracks, s, { b: { count: 3, lastPlayed: "" } }, now)[0].id,
    "b",
  );
  assert.equal(
    smartTracks(tracks, s, { a: { count: 4, lastPlayed: "" } }, now)[0].id,
    "a",
  );
  assert.equal(tracks.length, 3);
});
test("malformed and unbounded conditions fail closed", () => {
  for (const s of [
    { ...defaultSmart(), limit: -1 },
    { ...defaultSmart(), limit: Infinity },
    { ...defaultSmart(), rules: [] },
    { ...defaultSmart(), rules: Array(13).fill(defaultSmart().rules[0]) },
    {
      ...defaultSmart(),
      rules: [{ field: "plays", op: "contains", value: "1" }],
    },
  ]) {
    assert.equal(validSmart(s), false);
    assert.deepEqual(smartTracks(tracks, s), []);
  }
  assert.equal(validSmart(defaultSmart()), true);
});
