import test from "node:test";
import assert from "node:assert/strict";
import { codecSupport } from "../src/lib/media-codecs.ts";
test("reports actual decoder codec registration, not container extensions or optimistic defaults", () => {
  const rows = codecSupport({
    known: true,
    decoders: [{ codec: "H264" }, { codec: "hevc" }, { decoder: "av1" }],
  });
  assert.equal(rows.find((r) => r.name === "H264").supported, true);
  assert.equal(rows.find((r) => r.name === "HEVC").supported, true);
  assert.equal(rows.find((r) => r.name === "AV1").supported, false);
});
test("unreadable decoder registry remains unknown rather than unsupported or all supported", () => {
  assert.ok(
    codecSupport({ known: false, decoders: [] }).every(
      (r) => r.supported === null,
    ),
  );
});
