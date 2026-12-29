import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dependencyFingerprint, dependenciesReady, recordDependencies } from '../scripts/dependency-cache.mjs';
test('cache remains valid for app edits but invalidates on dependency and runtime changes',()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'archive-dependencies-'));
 try {
  writeFileSync(path.join(root,'package.json'),'{}');
  writeFileSync(path.join(root,'package-lock.json'),'{}');
  const key=dependencyFingerprint(root,'win32/x64/node24');
  assert.equal(dependenciesReady(root,key),false);
  for(const name of ['typescript','@tauri-apps/cli']){const p=path.join(root,'node_modules',name);mkdirSync(p,{recursive:true});writeFileSync(path.join(p,'package.json'),'{}');}
  recordDependencies(root,key);
  assert.equal(dependenciesReady(root,key),true);
  writeFileSync(path.join(root,'app.tsx'),'changed app source');
  assert.equal(dependencyFingerprint(root,'win32/x64/node24'),key);
  writeFileSync(path.join(root,'package-lock.json'),'{"updated":true}');
  assert.equal(dependenciesReady(root,dependencyFingerprint(root,'win32/x64/node24')),false);
  assert.notEqual(dependencyFingerprint(root,'win32/x64/node26'),dependencyFingerprint(root,'win32/x64/node24'));
  rmSync(path.join(root,'node_modules','typescript'),{recursive:true});
  assert.equal(dependenciesReady(root,key),false);
 } finally {rmSync(root,{recursive:true,force:true});}
});
test('release versions, formatting and build scripts do not reinstall identical npm dependencies',()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'archive-dependency-version-'));
 try {
  const pkg={version:'1.0.0',dependencies:{react:'19'},scripts:{build:'first',postinstall:'install-once'}};
  const lock={version:'1.0.0',packages:{'':{version:'1.0.0',dependencies:{react:'19'}},'node_modules/react':{version:'19.0.0',integrity:'checksum-a'}}};
  const save=()=>{writeFileSync(path.join(root,'package.json'),JSON.stringify(pkg,null,2));writeFileSync(path.join(root,'package-lock.json'),JSON.stringify(lock));};save();
  const before=dependencyFingerprint(root,'win32/x64/node24');
  pkg.version='1.0.1';pkg.scripts.build='changed build';lock.version='1.0.1';lock.packages[''].version='1.0.1';save();
  assert.equal(dependencyFingerprint(root,'win32/x64/node24'),before);
  lock.packages['node_modules/react'].integrity='checksum-b';save();assert.notEqual(dependencyFingerprint(root,'win32/x64/node24'),before);
  lock.packages['node_modules/react'].integrity='checksum-a';pkg.scripts.postinstall='changed installation';save();assert.notEqual(dependencyFingerprint(root,'win32/x64/node24'),before);
 }finally{rmSync(root,{recursive:true,force:true});}
});
