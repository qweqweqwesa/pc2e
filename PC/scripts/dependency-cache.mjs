import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
function canonical(value) {
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}
function dependencyInput(name,text) {
  if(name==='.npmrc')return text;
  const value=JSON.parse(text);
  delete value.version;
  if(name==='package.json'&&value.scripts){
    const lifecycle=['preinstall','install','postinstall','prepublish','prepare','preprepare','postprepare'];
    value.scripts=Object.fromEntries(Object.entries(value.scripts).filter(([name])=>lifecycle.includes(name)));
  }
  if(name==='package-lock.json'&&value.packages?.[''])delete value.packages[''].version;
  return JSON.stringify(canonical(value));
}
export function dependencyFingerprint(root, runtime = `${process.platform}/${process.arch}/node${process.versions.node.split('.')[0]}`) {
  const hash = createHash('sha256').update(runtime);
  for (const name of ['package.json', 'package-lock.json', '.npmrc']) {
    hash.update(`\0${name}\0`);
    const file = path.join(root, name);
    hash.update(existsSync(file) ? dependencyInput(name,readFileSync(file,'utf8')) : '<absent>');
  }
  return hash.digest('hex');
}
const stamp = root => path.join(root, 'node_modules', '.archive-dependency-fingerprint');
export function dependenciesReady(root, fingerprint) {
  try {
    return readFileSync(stamp(root), 'utf8') === fingerprint
      && existsSync(path.join(root, 'node_modules', 'typescript', 'package.json'))
      && existsSync(path.join(root, 'node_modules', '@tauri-apps', 'cli', 'package.json'));
  } catch { return false; }
}
// Call only after npm ci completed successfully. A failed install cannot mark the cache ready.
export function recordDependencies(root, fingerprint) { writeFileSync(stamp(root), fingerprint); }
