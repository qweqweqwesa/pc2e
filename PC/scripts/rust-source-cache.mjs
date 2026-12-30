import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const excluded = new Set(["target", ".git", "node_modules", "dist", "logs"]);
function hashFiles(base, inputs) {
  const hash = createHash("sha256");
  const walk = (name) => {
    const file = path.join(base, name);
    if (!existsSync(file)) return;
    const stat = lstatSync(file);
    if (stat.isSymbolicLink())
      throw Error(`Rust source link is not allowed: ${name}`);
    if (stat.isDirectory())
      for (const child of readdirSync(file).sort()) {
        if (!excluded.has(child)) walk(path.join(name, child));
      }
    else if (stat.isFile() && path.basename(file) !== "Cargo.lock")
      hash
        .update(name.replaceAll(path.sep, "/") + "\0")
        .update(readFileSync(file))
        .update("\0");
  };
  for (const input of inputs) walk(input);
  return hash.digest("hex");
}
function packageName(manifest) {
  const section = manifest.match(/\[package\]([\s\S]*?)(?=\n\[|$)/)?.[1];
  const name = section?.match(/^\s*name\s*=\s*"([a-zA-Z0-9_-]+)"/m)?.[1];
  if (!name) throw Error("Local Rust package name is missing.");
  return name;
}
export function rustSourceInputs(root) {
  const result = {};
  const crates = path.join(root, "crates");
  for (const entry of readdirSync(crates, { withFileTypes: true }).sort(
    (a, b) => a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory()) continue;
    const manifest = path.join(crates, entry.name, "Cargo.toml");
    if (!existsSync(manifest)) continue;
    const name = packageName(readFileSync(manifest, "utf8"));
    // Include the embedded public OAuth configuration without printing its content.
    const inputs = [
      `crates/${entry.name}`,
      ...(name === "archive-firebase" ? ["config"] : []),
    ];
    result[name] = hashFiles(root, inputs);
  }
  if(existsSync(path.join(root,"src-tauri/localsend/Cargo.toml")))
    result.localsend=hashFiles(root,["src-tauri/localsend"]);
  const appName = packageName(
    readFileSync(path.join(root, "src-tauri", "Cargo.toml"), "utf8"),
  );
  result[appName] = hashFiles(root, [
    "src-tauri/src",
    "src-tauri/build.rs",
    "src-tauri/Cargo.toml",
    "src-tauri/tauri.conf.json",
    "src-tauri/capabilities",
    "src-tauri/resources/optional-engines.json",
    "src/data/journal-initial.json",
  ]);
  return { appName, hashes: result };
}
export async function ensureRustSources(
  root,
  cacheDirectory,
  run,
  say = () => {},
) {
  const { appName, hashes } = rustSourceInputs(root);
  const stamp = path.join(cacheDirectory, "rust-source-content.json");
  const target = path.resolve(
    process.env.CARGO_TARGET_DIR || path.join(root, "src-tauri", "target"),
  );
  let previous = {};
  try {
    const saved = JSON.parse(readFileSync(stamp, "utf8"));
    if (saved.format === 1 && saved.target === target)
      previous = saved.hashes ?? {};
  } catch {}
  const changed = Object.keys(hashes).filter(
    (name) => previous[name] !== hashes[name],
  );
  if (!changed.length) {
    say("Rust 소스 내용 동일: 로컬 빌드 캐시 재사용");
    return [];
  }
  // Also rebuild the app that consumes changed public APIs. External dependencies stay cached.
  const packages = [...new Set([...changed, appName])].sort();
  say(
    `Rust 소스 변경 확인: ${packages.join(", ")} · 해당 로컬 패키지만 빌드 캐시 갱신`,
  );
  await run("cargo", [
    "clean",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--locked",
    "--offline",
    ...packages.flatMap((name) => ["--package", name]),
  ]);
  mkdirSync(cacheDirectory, { recursive: true });
  writeFileSync(
    stamp + ".writing",
    JSON.stringify({ format: 1, target, hashes }) + "\n",
  );
  renameSync(stamp + ".writing", stamp);
  return packages;
}
