import test from 'node:test';
import assert from 'node:assert/strict';
import {firestoreFileTransport,FILE_CHUNK_BYTES} from '../src/core/firestore-files.ts';
import {blobSha256} from '../src/lib/note-attachment.ts';
async function fixture(size=FILE_CHUNK_BYTES*2+7) {
 const bytes=Uint8Array.from({length:size},(_,i)=>i%251),blob=new Blob([bytes]),id=crypto.randomUUID();
 const file={id,fileName:id+'.bin',name:'사진 또는 파일',mime:'application/octet-stream',owner:'account:owner',size,createdAt:'2026-11-06T00:00:00Z',sha256:await blobSha256(blob)};
 const rows=new Map(),writes=[];let valid=true;
 const db={get:async id=>structuredClone(rows.get(id)??null),put:async(id,value)=>{const old=rows.get(id);if(old)assert.deepEqual(old,value);rows.set(id,structuredClone(value));writes.push(id);}};
 const api=firestoreFileTransport('owner',db,()=>valid),signal=new AbortController().signal;
 return {blob,file,rows,writes,db,api,signal,invalidate:()=>{valid=false;}};
}
test('Firestore file chunks roundtrip bytes and publish completion only after all parts',async()=>{
 const f=await fixture(),progress=[];
 await f.api.upload(f.file,f.blob,f.file.sha256,f.signal,n=>progress.push(n));
 assert.equal(f.writes.length,4);assert.equal(f.writes.at(-1),f.file.id+'_manifest');
 assert.deepEqual(progress,[FILE_CHUNK_BYTES,FILE_CHUNK_BYTES*2,f.file.size]);
 assert.deepEqual(new Uint8Array(await(await f.api.download(f.file,f.signal)).arrayBuffer()),new Uint8Array(await f.blob.arrayBuffer()));
 assert.deepEqual((await f.api.metadata(f.file)).owner,'account:owner');
});
test('empty attachment roundtrips without inventing a chunk',async()=>{
 const f=await fixture(0);await f.api.upload(f.file,f.blob,f.file.sha256,f.signal,()=>{});
 assert.equal(f.writes.length,1);assert.equal((await f.api.download(f.file,f.signal)).size,0);
});
test('interrupted file upload has no complete manifest and resumes identical immutable chunks',async()=>{
 const f=await fixture(),put=f.db.put;let fail=true;
 f.db.put=async(id,value)=>{if(fail&&id.endsWith('0001'))throw Error('offline');return put(id,value);};
 await assert.rejects(f.api.upload(f.file,f.blob,f.file.sha256,f.signal,()=>{}));
 assert.equal(await f.api.metadata(f.file),null);fail=false;
 await f.api.upload(f.file,f.blob,f.file.sha256,f.signal,()=>{});assert.equal((await f.api.download(f.file,f.signal)).size,f.file.size);
});
test('missing, corrupt or out-of-order chunks never produce a usable file',async()=>{
 for(const fault of ['missing','index','hash','bytes']) {
  const f=await fixture();await f.api.upload(f.file,f.blob,f.file.sha256,f.signal,()=>{});
  const key=f.file.id+'_part_0000',part=f.rows.get(key);
  if(fault==='missing')f.rows.delete(key);
  if(fault==='index')part.index=1;
  if(fault==='hash')part.sha256='0'.repeat(64);
  if(fault==='bytes')part.data='AAAA';
  await assert.rejects(f.api.download(f.file,f.signal));
 }
});
test('foreign owner, changed account and cancelled transfers cannot publish a manifest',async()=>{
 const f=await fixture();await assert.rejects(f.api.upload({...f.file,owner:'owner'},f.blob,f.file.sha256,f.signal,()=>{}));
 const abort=new AbortController();abort.abort();await assert.rejects(f.api.upload(f.file,f.blob,f.file.sha256,abort.signal,()=>{}));
 f.invalidate();await assert.rejects(f.api.upload(f.file,f.blob,f.file.sha256,f.signal,()=>{}));assert.equal(f.rows.size,0);
});
test('same file ID with a different manifest or source hash is rejected',async()=>{
 const f=await fixture();await assert.rejects(f.api.upload(f.file,f.blob,'0'.repeat(64),f.signal,()=>{}));
 await f.api.upload(f.file,f.blob,f.file.sha256,f.signal,()=>{});
 f.rows.get(f.file.id+'_manifest').owner='account:other';await assert.rejects(f.api.metadata(f.file));
});
