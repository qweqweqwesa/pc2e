import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const root = path.resolve("src-tauri/resources/media-engine"),
  m = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
for (const required of ["mpv/libmpv-2.dll", "ffmpeg/ffmpeg.exe"])
  if (!m.files.some((f) => f.path === required))
    throw Error("Missing bundled engine " + required);
for (const f of m.files) {
  const p = path.resolve(root, f.path);
  if (!p.startsWith(root + path.sep))
    throw Error("Invalid engine manifest path");
  if (!fs.existsSync(p)) {
    if (/\.(dll|exe)$/.test(f.path)) continue;
    throw Error("Missing engine notice " + f.path);
  }
  const bytes = fs.readFileSync(p);
  const matches = (data) =>
    data.length === f.size &&
    createHash("sha256").update(data).digest("hex") === f.sha256;
  if (matches(bytes)) continue;

  // Only bundled notices may have acquired CRLF during checkout.
  // Latin-1 round-trips every byte, including non-ASCII license text.
  if (f.path === "UPSTREAM.md" || f.path.startsWith("licenses/")) {
    const lf = Buffer.from(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
    if (matches(lf)) continue;
  }
  throw Error("Engine checksum mismatch: " + f.path);
}
console.log("Optional engine catalog and included notices: verified");
