import test from "node:test";
import assert from "node:assert/strict";
import {
  playbackShortcut,
  reconnectMessage,
  defaultPlayerPreferences,
  subtitleEncodings,
} from "../src/lib/media-player.ts";
const key = (code, extra = {}) => ({
  code,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...extra,
});
test("player shortcuts distinguish seek, shifted seek, playlist and OS modifiers", () => {
  assert.deepEqual(playbackShortcut(key("ArrowRight")), {
    action: "seek-relative",
    value: 5,
  });
  assert.deepEqual(playbackShortcut(key("ArrowLeft", { shiftKey: true })), {
    action: "seek-relative",
    value: -30,
  });
  assert.equal(playbackShortcut(key("KeyN")).action, "next");
  assert.equal(playbackShortcut(key("KeyP")).action, "previous");
  assert.equal(playbackShortcut(key("Space", { ctrlKey: true })), null);
  assert.equal(playbackShortcut(key("Tab")), null);
});
test("reconnect results distinguish cancellation, ambiguity and incomplete search", () => {
  assert.equal(reconnectMessage({ cancelled: true }), "");
  assert.match(
    reconnectMessage({ linked: 2, remaining: 1 }),
    /2개 다시 연결.*1개 누락/,
  );
  assert.match(
    reconnectMessage({ linked: 0, ambiguous: 2, limited: true }),
    /직접 선택.*모두 확인하지 못/,
  );
});
test("resume and playback opt-ins and Korean subtitle encodings are explicit", () => {
  assert.equal(defaultPlayerPreferences.resume, true);
  assert.equal(defaultPlayerPreferences.autoNext, true);
  assert.equal(defaultPlayerPreferences.folderQueue, true);
  assert.ok(subtitleEncodings.some(([v]) => v === "+cp949"));
});
