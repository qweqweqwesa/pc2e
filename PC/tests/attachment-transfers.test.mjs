import test from 'node:test';
import assert from 'node:assert/strict';
import {AttachmentTransfers} from '../src/core/attachment-transfers.ts';
import {blobSha256,isNoteAttachment} from '../src/lib/note-attachment.ts';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function fixture() {
 const blob=new Blob(['account-private-file']),id=crypto.randomUUID();
 const file={id,fileName:id+'.txt',name:'file.txt',size:blob.size,mime:'text/plain',owner:'account:alice',createdAt:new Date().toISOString(),sha256:await blobSha256(blob)};
 const manifest={size:file.size,sha256:file.sha256,fileName:file.fileName,owner:file.owner};
 const remote=new Map(),local=new Map([[id,blob]]),calls=[],states=[];
 const localAPI={read:async f=>{calls.push('read');return local.get(f.id)??null;},cache:async(f,b,signal)=>{assert.equal(signal.aborted,false);calls.push('cache');local.set(f.id,b);}};
 const remoteAPI={metadata:async f=>{calls.push('metadata');return remote.get(f.id)?.manifest??null;},upload:async(f,b,hash,signal,progress)=>{assert.equal(signal.aborted,false);calls.push('upload');progress(b.size);remote.set(f.id,{blob:b,manifest:{...manifest,sha256:hash}});},download:async f=>{calls.push('download');return remote.get(f.id).blob;}};
 let valid=true;
 const make=()=>new AttachmentTransfers('account:alice',localAPI,remoteAPI,()=>valid,(f,s)=>states.push(s));
 return {blob,file,manifest,remote,local,calls,states,localAPI,remoteAPI,make,invalidate:()=>{valid=false;}};
}
test('upload deduplicates per file and a restart accepts an identical immutable object',async()=>{
 const f=await fixture(),a=f.make();
 await Promise.all([a.ensureUploaded(f.file),a.ensureUploaded(f.file)]);
 assert.equal(f.calls.filter(v=>v==='upload').length,1);
 assert.equal(await f.remote.get(f.file.id).blob.text(),'account-private-file');
 await f.make().ensureUploaded(f.file);
 assert.equal(f.calls.filter(v=>v==='upload').length,1);
 assert.equal(f.states.at(-1).phase,'ready');
});
test('an already uploaded attachment is checked again after remote removal', async () => {
 const f=await fixture(), transfers=f.make();
 await transfers.ensureUploaded(f.file);
 f.remote.clear();
 await transfers.ensureUploaded(f.file);
 assert.equal(f.calls.filter(value=>value==='upload').length,2);
 assert.equal(await f.remote.get(f.file.id).blob.text(),'account-private-file');
 f.remote.clear();
 f.local.clear();
 await assert.rejects(transfers.ensureUploaded(f.file),/원본이 이 기기와 서버에 없습니다/);
 assert.equal(f.states.at(-1).phase,'error');
});
test('an unavailable upload rejects so note metadata cannot be acknowledged; retry keeps the file ID',async()=>{
 const f=await fixture();let fail=true;
 f.remoteAPI.upload=async(file,blob,hash)=>{if(fail)throw Object.assign(Error('network'),{code:'storage/retry-limit-exceeded'});f.remote.set(file.id,{blob,manifest:f.manifest});};
 const a=f.make();await assert.rejects(a.ensureUploaded(f.file));assert.equal(f.states.at(-1).phase,'error');
 assert.ok(f.local.has(f.file.id));fail=false;await a.ensureUploaded(f.file);assert.ok(f.remote.has(f.file.id));
});
test('foreign accounts and forged local paths are rejected before any file access',async()=>{
 const f=await fixture(),a=f.make();
 for(const patch of [{owner:'account:bob'},{fileName:'../secret.txt'},{size:50*1024*1024+1},{sha256:'invalid'}]) {
   if(patch.owner === undefined) assert.equal(isNoteAttachment({...f.file,...patch}),false);
   await assert.rejects(async()=>a.ensureUploaded({...f.file,...patch}));
 }
 assert.deepEqual(f.calls,[]);
});
test('download verifies the remote manifest and bytes before caching, then works offline',async()=>{
 const f=await fixture();f.remote.set(f.file.id,{blob:f.blob,manifest:f.manifest});f.local.clear();
 const a=f.make();await Promise.all([a.ensureLocal(f.file),a.ensureLocal(f.file)]);
 assert.equal(f.calls.filter(v=>v==='download').length,1);assert.equal(await f.local.get(f.file.id).text(),'account-private-file');
 f.remote.clear();await a.ensureLocal(f.file);assert.equal(f.calls.filter(v=>v==='download').length,1);
});
test('corrupt bytes or a contradictory manifest never overwrite a local cache',async()=>{
 for(const bad of ['hash','size','owner','bytes']) {
   const f=await fixture();f.local.clear();const manifest={...f.manifest};
   if(bad==='hash')manifest.sha256='0'.repeat(64);if(bad==='size')manifest.size++;if(bad==='owner')manifest.owner='account:bob';
   f.remote.set(f.file.id,{blob:bad==='bytes'?new Blob(['x'.repeat(f.file.size)]):f.blob,manifest});
   await assert.rejects(f.make().ensureLocal(f.file));assert.equal(f.local.size,0);
 }
});
test('a missing local file is accepted only if the server already has the matching object',async()=>{
 const f=await fixture();f.local.clear();await assert.rejects(f.make().ensureUploaded(f.file));
 f.remote.set(f.file.id,{blob:f.blob,manifest:f.manifest});await f.make().ensureUploaded(f.file);
 assert.ok(!f.calls.includes('upload'));assert.ok(!f.calls.includes('download'));
});
test('stop rejects late downloads and cancels queued work without caching or publishing success',async()=>{
 const f=await fixture();f.local.clear();const wait=deferred();let downloads=0;
 f.remoteAPI.metadata=async()=>f.manifest;
 f.remoteAPI.download=async()=>{downloads++;await wait.promise;return f.blob;};
 const a=f.make();const result=a.ensureLocal(f.file);await new Promise(r=>setImmediate(r));
 a.stop();wait.resolve();await assert.rejects(result);assert.equal(f.local.size,0);assert.equal(f.states.at(-1).phase,'downloading');assert.equal(downloads,1);
});
test('account changes during local reads prevent requests to the old account',async()=>{
 const f=await fixture(),wait=deferred();f.localAPI.read=async()=>{await wait.promise;return f.blob;};
 const a=f.make(),result=a.ensureUploaded(f.file);f.invalidate();wait.resolve();await assert.rejects(result);assert.deepEqual(f.calls,[]);
});
test('at most two file bodies are processed concurrently and stop drains the waiting queue',async()=>{
 const f=await fixture(),wait=deferred();let active=0,max=0;
 f.localAPI.read=async()=>{active++;max=Math.max(max,active);await wait.promise;active--;return f.blob;};
 const a=f.make();const jobs=Array.from({length:8},()=>{const id=crypto.randomUUID();return a.ensureUploaded({...f.file,id,fileName:id+'.txt'});});
 await new Promise(r=>setImmediate(r));assert.equal(max,2);a.stop();wait.resolve();
 const results=await Promise.allSettled(jobs);assert.ok(results.every(r=>r.status==='rejected'));assert.equal(max,2);
});

test("deferred sync requires account-owned, readable and verified bytes",async()=>{
 const f=await fixture(),transfer=f.make();
 assert.equal(await transfer.verifiedLocal(f.file),true);
 f.local.set(f.file.id,new Blob(["x".repeat(f.blob.size)]));
 assert.equal(await transfer.verifiedLocal(f.file),false);
 f.local.delete(f.file.id);
 assert.equal(await transfer.verifiedLocal(f.file),false);
 await assert.rejects(transfer.verifiedLocal({...f.file,owner:"account:bob"}));
});
test("switching accounts cancels deferred file verification",async()=>{
 const f=await fixture(),transfer=f.make();
 f.invalidate();
 await assert.rejects(transfer.verifiedLocal(f.file));
});
