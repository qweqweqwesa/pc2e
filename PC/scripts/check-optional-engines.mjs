import fs from "node:fs";
import assert from "node:assert/strict";
const packages = JSON.parse(
  fs.readFileSync(
    new URL("../src-tauri/resources/optional-engines.json", import.meta.url),
    "utf8",
  ),
);
assert.deepEqual(
  packages.map((p) => p.id),
  ["video", "audio"],
);
const media = JSON.parse(
  fs.readFileSync(
    new URL(
      "../src-tauri/resources/media-engine/manifest.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
for (const p of packages) {
  const url = new URL(p.url);
  assert.equal(url.protocol, "https:");
  assert.equal(url.hostname, "github.com");
  assert.match(p.version, /^[a-zA-Z0-9.-]+$/);
  assert.match(p.sha256, /^[a-f0-9]{64}$/);
  assert.ok(p.maxBytes > 0 && p.maxBytes <= 128 * 1048576);
  assert.ok(p.files.length > 0);
  assert.equal(new Set(p.files.map((f) => f.path)).size, p.files.length);
  for (const f of p.files) {
    assert.match(
      f.path,
      /^(mpv\/[a-zA-Z0-9.-]+\.dll|ffmpeg\/[a-zA-Z0-9.-]+\.(dll|exe))$/,
    );
    assert.match(f.sha256, /^[a-f0-9]{64}$/);
    assert.ok(f.size > 0);
    const baseline = media.files.find(
      (b) => b.path === f.path,
    );
    assert.ok(baseline);
    assert.equal(f.sha256, baseline.sha256);
    assert.equal(f.size, baseline.size ?? baseline.bytes);
  }
}
console.log(
  "Optional catalog: fixed official URLs, bounded sizes and original payload hashes verified",
);
