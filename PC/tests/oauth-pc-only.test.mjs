import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
const run=promisify(execFile);
test('PC OAuth build checks run from an isolated PC-only source tree without iPhone files',async()=>{
  const fixture=mkdtempSync(join(tmpdir(),'archive-pc-oauth-'));
  try {
    const project=join(fixture,'source','PC');
    const inputs=['tests/oauth-embedded-config.test.mjs','config/google-desktop-oauth.json','config/firebase-public.json','crates/archive-firebase/src/lib.rs','src-tauri/src/firebase.rs','src-tauri/src/lib.rs','src/core/AccountPanel.tsx'];
    for(const relative of inputs){const destination=join(project,relative);mkdirSync(dirname(destination),{recursive:true});copyFileSync(new URL('../'+relative,import.meta.url),destination);}
    writeFileSync(join(project,'package.json'),'{"type":"module"}\n');
    assert.equal(existsSync(join(fixture,'source','iPhone')),false);
    const childEnv={...process.env};
    delete childEnv.NODE_TEST_CONTEXT;
    const {stdout}=await run(process.execPath,['--test','--test-reporter=tap','tests/oauth-embedded-config.test.mjs'],{cwd:project,timeout:15000,env:childEnv});
    assert.match(stdout,/# tests 2\b/);
    assert.match(stdout,/# pass 2\b/);
    assert.match(stdout,/# fail 0\b/);
    assert.match(stdout,/# skipped 0\b/);
  } finally {rmSync(fixture,{recursive:true,force:true});}
});
