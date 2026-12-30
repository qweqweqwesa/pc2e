import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function cargoInputs(root) {
  const manifests=['src-tauri/Cargo.toml'];
  if(existsSync(path.join(root,'src-tauri/localsend/Cargo.toml')))manifests.push('src-tauri/localsend/Cargo.toml');
  const crates=path.join(root,'crates');
  if(existsSync(crates))for(const entry of readdirSync(crates,{withFileTypes:true})){
    if(entry.isDirectory()&&existsSync(path.join(crates,entry.name,'Cargo.toml')))manifests.push(`crates/${entry.name}/Cargo.toml`);
  }
  for(const file of ['.cargo/config','.cargo/config.toml','src-tauri/.cargo/config','src-tauri/.cargo/config.toml','rust-toolchain','rust-toolchain.toml'])if(existsSync(path.join(root,file)))manifests.push(file);
  const hash=createHash('sha256').update('archive-app-cargo-lock-v1');
  for(const name of manifests.sort())hash.update(`\0${name}\0`).update(readFileSync(path.join(root,name)));
  return hash.digest('hex');
}
export async function ensureAppLock(root,cacheDirectory,run,say=()=>{}) {
  const lock=path.join(root,'src-tauri','Cargo.lock'),stamp=path.join(cacheDirectory,'app-cargo-lock.json');
  const inputs=cargoInputs(root);
  try {
    const saved=JSON.parse(readFileSync(stamp,'utf8'));
    if(saved.inputs===inputs&&saved.lock===digest(readFileSync(lock))){say('Rust 의존성 동일: 이 PC에서 생성한 Cargo.lock 재사용');return false;}
  }catch{}
  say('Rust 의존성 확인: 현재 레지스트리에서 Cargo.lock 생성 (최초 또는 Cargo 설정 변경 시)');
  try {
    say('저장된 Rust 캐시로 먼저 확인합니다 (네트워크 대기 없음).');
    await run('cargo',['generate-lockfile','--manifest-path','src-tauri/Cargo.toml','--offline']);
  }catch{
    say('캐시만으로 해결하지 못해 레지스트리에 연결합니다. 자세한 원인은 위 출력에 남습니다.');
    await run('cargo',['generate-lockfile','--manifest-path','src-tauri/Cargo.toml']);
  }
  // Record only a lockfile successfully produced by Cargo, never invented versions/checksums.
  const record={inputs,lock:digest(readFileSync(lock))};
  mkdirSync(cacheDirectory,{recursive:true});
  writeFileSync(stamp+'.writing',JSON.stringify(record)+'\n');renameSync(stamp+'.writing',stamp);
  return true;
}
