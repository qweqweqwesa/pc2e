import test from "node:test";
import assert from "node:assert/strict";
import { resolveStart, visit, timeline, move } from "../src/lib/history.ts";
const home = {
  view: "home",
  module: "notes",
  filter: "all",
  detail: null,
  page: 0,
  packID: "packs",
};
const music = {
  ...home,
  view: "library",
  module: "music",
  filter: "albums",
  detail: "A",
  page: 3,
};
test("Back and Forward restore the album, page and pack across workspaces", () => {
  const drive = { ...music, view: "drive", packID: "drive" };
  const s = visit(visit(timeline(home), music), drive);
  const prev = move(s, -1);
  assert.deepEqual(prev.entries[prev.index], music);
  assert.deepEqual(move(prev, 1), s);
  assert.equal(move(s, 1), s);
  assert.equal(visit(prev, music), prev);
  assert.deepEqual(
    visit(prev, { ...home, view: "share" }).entries.map((i) => i.view),
    ["home", "library", "share"],
  );
});
test("History is bounded, never wraps at its oldest entry", () => {
  let s = timeline(home);
  assert.equal(move(s, -1), s);
  for (let page = 0; page < 200; page++) s = visit(s, { ...music, page });
  assert.equal(s.entries.length, 100);
  assert.equal(s.entries[s.index].page, 199);
});
test("Startup rejects stale, hidden and desktop-only destinations", () => {
  const start = (id, desktop = true) =>
    resolveStart(id, ["music", "notes"], "notes", desktop, ["packs", "drive"]);
  for (const id of ["media", "pack:removed", null, "manage"])
    assert.equal(start(id).view, "home");
  assert.equal(start("music").module, "music");
  assert.equal(start("share", false).view, "home");
  assert.equal(start("pack:drive").packID, "drive");
  assert.equal(start("pack:drive", false).view, "home");
});
