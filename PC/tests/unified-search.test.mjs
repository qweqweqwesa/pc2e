import test from "node:test";
import assert from "node:assert/strict";
import { unifiedSearch } from "../src/lib/unified-search.ts";
const sources = () => ({ notes: [], events: [], journal: [], tracks: [] });
test("search combines four modules with title ranking and all-word matching", () => {
  const s = sources();
  s.notes = [
    {
      id: "n",
      title: "도쿄 여행",
      body: "항공권 예약",
      tasks: [],
      folder: "여행",
    },
  ];
  s.events = [
    { id: "e", title: "공항 이동", date: "2026-11-01", notes: "도쿄 여행" },
  ];
  s.journal = [{ id: "j", title: "여행 안내", kind: "책", creator: "도쿄" }];
  s.tracks = [{ id: "m", name: "도쿄 여행", album: "추억" }];
  const r = unifiedSearch(s, "도쿄 여행");
  assert.equal(r.total, 4);
  assert.deepEqual(r.counts, { notes: 1, calendar: 1, journal: 1, music: 1 });
  assert.equal(r.items[0].score, 0);
  assert.equal(unifiedSearch(s, "항공권 예약").items[0].id, "n");
  assert.equal(unifiedSearch(s, "도쿄 여행", "calendar").items[0].id, "e");
});
test("locked body, trash, removed tracks and old essays never become searchable", () => {
  const s = sources();
  s.notes = [
    {
      id: "locked",
      title: "잠금 제목",
      body: "secret",
      extra: "secret",
      tags: ["secret"],
      locked: {},
      tasks: [{ text: "secret" }],
    },
    { id: "deleted", title: "secret", deleted: true },
  ];
  s.tracks = [{ id: "m", name: "secret", album: "", removedAt: "yes" }];
  s.journal = [{ id: "j", title: "제목", kind: "책", review: "secret" }];
  assert.equal(unifiedSearch(s, "secret").total, 0);
  const hit = unifiedSearch(s, "잠금").items[0];
  assert.equal(hit.id, "locked");
  assert.equal(hit.detail.includes("secret"), false);
});
test("rich body and attachment names are searchable without reading file bytes", () => {
  const s = sources();
  s.notes = [
    {
      id: "n",
      title: "연구",
      body: "",
      bodyDocument: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "검색 대상 본문" }],
          },
        ],
      },
      folder: "개인",
      attachments: [{ name: "자료.pdf" }],
    },
  ];
  assert.equal(unifiedSearch(s, "대상 본문").total, 1);
  assert.match(unifiedSearch(s, "대상 본문").items[0].detail, /대상 본문/);
  assert.equal(unifiedSearch(s, "자료.pdf").total, 1);
});
test("cancelled calendar entries are omitted and moved exceptions retain their original date target", () => {
  const s = sources();
  s.events = [
    {
      id: "e",
      title: "반복",
      date: "2026-11-01",
      repeat: { frequency: "daily", interval: 1 },
      exceptions: {
        "2026-11-01": { cancelled: true },
        "2026-11-02": { event: { title: "이동한 회차", date: "2026-11-05" } },
      },
    },
  ];
  const hit = unifiedSearch(s, "이동한").items[0];
  assert.equal(hit.date, "2026-11-02");
  assert.match(hit.detail, /2026-11-05/);
});
test("search is normalized, blank input yields no results, rendering is capped and order is stable", () => {
  const s = sources();
  s.tracks = Array.from({ length: 150 }, (_, i) => ({
    id: String(i),
    name: "ＡＬＢＵＭ " + i,
    album: "음악",
  }));
  assert.equal(unifiedSearch(s, "").total, 0);
  const r = unifiedSearch(s, "album");
  assert.equal(r.total, 150);
  assert.equal(r.items.length, 120);
  assert.deepEqual(r.items, unifiedSearch(s, "album").items);
});
