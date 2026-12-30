import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({stdin:{contents:'export * from "./src/lib/ordered-import";export * from "./src/lib/copy-stream";',resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm'});
const {orderedImport,copyStream}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('look-ahead overlaps the next tag read but preserves serial commit order and bounded preparation',async()=>{
 const gates=Array.from({length:5},deferred),started=[],committed=[];let active=0,peak=0,inCommit=0;
 const firstCommit=deferred();
 const run=orderedImport([0,1,2,3,4],async n=>{started.push(n);peak=Math.max(peak,++active);await gates[n].promise;active--;return n;},async n=>{assert.equal(inCommit++,0);if(n===0)await firstCommit.promise;committed.push(n);inCommit--;},()=>false);
 await tick();assert.deepEqual(started,[0,1]);gates[1].resolve();await tick();assert.deepEqual(committed,[]);gates[0].resolve();await tick();assert.deepEqual(started,[0,1]);firstCommit.resolve();await tick();gates.forEach(g=>g.resolve());await run;assert.deepEqual(committed,[0,1,2,3,4]);assert.ok(peak<=2);
});
test('a save failure preserves earlier commits, starts no more work and drains outstanding tag preparation',async()=>{
 const later=deferred(),committed=[],started=[];let completed=false;
 const run=orderedImport([0,1,2,3],async n=>{started.push(n);if(n===2)await later.promise;return n;},async n=>{if(n===1)throw Error('disk full');committed.push(n);},()=>false).finally(()=>{completed=true;});
 const failed=assert.rejects(run,/disk full/);await tick();assert.equal(completed,false);assert.deepEqual(committed,[0]);assert.deepEqual(started,[0,1,2]);later.resolve();await failed;assert.equal(completed,true);
});
test('cancellation skips speculative commits and no unhandled failure escapes cleanup',async()=>{
 const gate=deferred(),committed=[];let cancelled=false;
 const run=orderedImport([0,1,2],async n=>{if(n===1){await gate.promise;throw Error('late read error');}return n;},async n=>{committed.push(n);cancelled=true;},()=>cancelled);
 await tick();gate.resolve();await run;assert.deepEqual(committed,[0]);
});
function streamBytes(bytes,chunkSize){let offset=0;return new ReadableStream({pull(c){if(offset===bytes.length){c.close();return;}c.enqueue(bytes.slice(offset,offset+chunkSize));offset=Math.min(bytes.length,offset+chunkSize);}});}
test('small input chunks use four writes instead of 64, with identical bytes',async()=>{
 const data=Uint8Array.from({length:4*1024*1024},(_,i)=>i%251),written=[];
 await copyStream(streamBytes(data,64*1024),async bytes=>{written.push(bytes.slice());return bytes.length;});
 assert.equal(written.length,4);assert.deepEqual(Buffer.concat(written),Buffer.from(data));
});
test('partial writes and final partial buffers preserve exact ordering',async()=>{
 const data=Uint8Array.from({length:1024*1024+317},(_,i)=>i%239),written=[];
 await copyStream(streamBytes(data,17777),async bytes=>{const n=Math.min(100003,bytes.length);written.push(bytes.slice(0,n));return n;});assert.deepEqual(Buffer.concat(written),Buffer.from(data));
});
test('invalid write results cancel the reader and stop without continuing',async()=>{
 for(const result of [0,-1,NaN,Infinity,1.5,2*1024*1024]){
 let cancelled=false;const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array(1024*1024));},cancel(){cancelled=true;}});
 await assert.rejects(copyStream(stream,async()=>result),/복사가 중단/);assert.equal(cancelled,true);assert.equal(stream.locked,false);
 }
});
test('cancelling a stream copy stops writes and releases the reader',async()=>{
 let cancelled=false,writes=0;const stream=new ReadableStream({pull(c){c.enqueue(new Uint8Array(1024*1024));}});
 await assert.rejects(copyStream(stream,async bytes=>{writes++;cancelled=true;return bytes.length;},()=>cancelled),/중단/);assert.equal(writes,1);assert.equal(stream.locked,false);
});
