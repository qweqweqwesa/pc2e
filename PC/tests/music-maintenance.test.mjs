import test from "node:test";
import assert from "node:assert/strict";
import { runMusicMaintenance } from "../src/lib/music-maintenance.ts";
const status = (patch = {}) => ({
  id: "job-1",
  mode: "refresh",
  running: true,
  done: 0,
  total: 2,
  saved: 0,
  failed: 0,
  current: "곡",
  cancelled: false,
  errors: [],
  ...patch,
});
function bridge(overrides = {}) {
  const events = [];
  let concurrent = 0,
    max = 0;
  const value = {
    epoch: () => "epoch-1",
    start: async (mode, ids, epoch) => {
      events.push(["start", mode, ids, epoch]);
      return status();
    },
    status: async () => {
      concurrent++;
      max = Math.max(max, concurrent);
      await Promise.resolve();
      concurrent--;
      return status({
        running: false,
        done: 2,
        saved: 1,
        failed: 1,
        errors: ["파일 없음"],
      });
    },
    delay: async () => {},
    publish: (job) => events.push(["publish", structuredClone(job)]),
    refresh: async (epoch) => events.push(["refresh", epoch]),
    ...overrides,
  };
  return { value, events, max: () => max };
}
test("music scan deduplicates targets, polls serially and refreshes successful records despite partial failures", async () => {
  const b = bridge();
  await runMusicMaintenance(
    b.value,
    "refresh",
    ["a", "a", "b"],
    new AbortController().signal,
  );
  assert.deepEqual(b.events[0], ["start", "refresh", ["a", "b"], "epoch-1"]);
  assert.equal(b.max(), 1);
  assert.equal(b.events[2][1].failed, 1);
  assert.deepEqual(b.events.at(-1), ["refresh", "epoch-1"]);
});
test("all-library ReplayGain request retains null scope and cancelled partial results are refreshed", async () => {
  const b = bridge({
    status: async () =>
      status({ running: false, cancelled: true, done: 1, saved: 1 }),
  });
  await runMusicMaintenance(
    b.value,
    "replaygain",
    null,
    new AbortController().signal,
  );
  assert.deepEqual(b.events[0], ["start", "replaygain", null, "epoch-1"]);
  assert.equal(b.events[2][1].cancelled, true);
  assert.deepEqual(b.events.at(-1), ["refresh", "epoch-1"]);
});
test("session switches during start or status cannot publish or refresh another account", async () => {
  for (const point of ["start", "status"]) {
    let epoch = "epoch-1";
    const b = bridge({
      epoch: () => epoch,
      [point]: async () => {
        epoch = "epoch-2";
        return status({ running: false });
      },
    });
    await runMusicMaintenance(
      b.value,
      "refresh",
      null,
      new AbortController().signal,
    );
    assert.ok(!b.events.some((e) => e[0] === "refresh"));
    assert.equal(
      b.events.filter((e) => e[0] === "publish").length,
      point === "start" ? 0 : 1,
    );
  }
});
test("unmount cancellation stops polling and a foreign job is rejected with committed records refreshed", async () => {
  const controller = new AbortController();
  let polls = 0;
  const cancelled = bridge({
    delay: async () => controller.abort(),
    status: async () => {
      polls++;
      return status();
    },
  });
  await runMusicMaintenance(
    cancelled.value,
    "refresh",
    null,
    controller.signal,
  );
  assert.equal(polls, 0);
  assert.ok(!cancelled.events.some((e) => e[0] === "refresh"));
  const changed = bridge({ status: async () => status({ id: "another-job" }) });
  await assert.rejects(
    runMusicMaintenance(
      changed.value,
      "refresh",
      null,
      new AbortController().signal,
    ),
    /작업이 변경/,
  );
  assert.deepEqual(changed.events.at(-1), ["refresh", "epoch-1"]);
});
test("lost status responses refresh committed records and propagate the failure", async () => {
  const b = bridge({
    status: async () => {
      throw Error("transport failure");
    },
  });
  await assert.rejects(
    runMusicMaintenance(b.value, "refresh", null, new AbortController().signal),
    /transport failure/,
  );
  assert.deepEqual(b.events.at(-1), ["refresh", "epoch-1"]);
});
