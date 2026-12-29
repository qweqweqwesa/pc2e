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
  const b = fs.readFileSync(p);
  if (
    b.length !== f.size ||
    createHash("sha256").update(b).digest("hex") !== f.sha256
  )
    throw Error("Engine checksum mismatch: " + f.path);
}
console.log("Optional engine catalog and included notices: verified");
