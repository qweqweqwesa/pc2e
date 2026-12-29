import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {fileURLToPath} from 'node:url';
import {createNote} from '../src/lib/model.ts';
const mocks={
 '../lib/desktop':'export const isDesktop=true;',
 './repository':`const h=globalThis.__broker;export const repository={session:()=>h.session(),list:()=>h.list()};`,
 './note-files':`const h=globalThis.__broker;export const noteFileOwner=s=>s.uid===null?'guest':'account:'+s.uid;export const registerNoteFileDownloader=fn=>{h.download=fn;return()=>{};};`,
 './attachment-status':`const h=globalThis.__broker;export const attachmentSyncChanged=()=>{h.changed++;};`,
 '@tauri-apps/api/window':`const h=globalThis.__broker;export const getCurrentWindow=()=>({label:h.label});`,
 '@tauri-apps/api/event':`const h=globalThis.__broker;export const listen=(...args)=>h.listen(...args);export const emitTo=(...args)=>h.emitTo(...args);export const emit=(...args)=>h.emit(...args);`,
};
const bundled=await build({entryPoints:[fileURLToPath(new URL('../src/core/note-file-broker.ts',import.meta.url))],bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'native-boundaries',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'test'}:undefined);b.onLoad({filter:/.*/,namespace:'test'},a=>({contents:mocks[a.path],loader:'js'}));}}]});
let serial=0;
async function harness() {
 let current={uid:'alice',epoch:'one'};const note=createNote(),id=crypto.randomUUID();
 const file={id,fileName:id+'.txt',name:'file.txt',mime:'text/plain',size:3,owner:'account:alice',createdAt:new Date().toISOString()};note.attachments=[file];
 const windows=new Map(),sent=[],downloads=[];
 const make=async label=>{
  const handlers=new Map();windows.set(label,handlers);
  const h={label,changed:0,session:()=>current,list:async()=>[{id:note.id,data:note}],
   listen:async(name,fn)=>{const list=handlers.get(name)??new Set();list.add(fn);handlers.set(name,list);return()=>list.delete(fn);},
   emitTo:async(target,name,payload)=>{sent.push({target,name,payload});for(const fn of windows.get(target)?.get(name)??[])queueMicrotask(()=>fn({payload}));},
   emit:async(name,payload)=>{for(const handlers of windows.values())for(const fn of handlers.get(name)??[])queueMicrotask(()=>fn({payload}));},
  };
  globalThis.__broker=h;
  const api=await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}#${++serial}`);
  await api.initializeNoteFileBroker(label==='main'?()=>[note]:undefined);return {h,api,handlers};
 };
 const main=await make('main'),child=await make('note-'+note.id);
 const stop=main.api.registerMainFileServer(async value=>{downloads.push(value.id);});
 return {main,child,note,file,stop,downloads,sent,switchAccount:()=>{current={uid:'bob',epoch:'two'};}};
}
test('a note window requests its account file through main without receiving credentials',async()=>{
 const s=await harness();await s.child.h.download(s.file,s.file.owner);
 assert.deepEqual(s.downloads,[s.file.id]);assert.equal(s.child.handlers.get('notes:files:reply').size,0);
 const request=s.sent.find(v=>v.name==='notes:files:request').payload;
 assert.deepEqual(Object.keys(request).sort(),['attachmentId','epoch','fileName','owner','replyTo','requestId','sha256','size'].sort());
 assert.ok(!JSON.stringify(request).includes('token'));
});
test('stopped sync, foreign owners and files not referenced by a current note cannot be served',async()=>{
 const s=await harness();s.stop();await assert.rejects(s.child.h.download(s.file,s.file.owner),/동기화/);
 s.main.api.registerMainFileServer(async file=>s.downloads.push(file.id));
 await assert.rejects(s.child.h.download(s.file,'account:bob'),/계정/);
 await assert.rejects(s.child.h.download({...s.file,id:crypto.randomUUID()},s.file.owner),/찾지 못/);
 await assert.rejects(s.child.h.download({...s.file,size:99},s.file.owner),/찾지 못/);
 s.note.deleted=true;await assert.rejects(s.child.h.download(s.file,s.file.owner),/찾지 못/);
 assert.deepEqual(s.downloads,[]);
});
test('a late main-window reply after an account switch cannot satisfy the old request',async()=>{
 const s=await harness();let finish,started;
 const wait=new Promise(r=>finish=r),began=new Promise(r=>started=r);
 s.main.api.registerMainFileServer(async()=>{started();await wait;});
 const pending=s.child.h.download(s.file,s.file.owner);await began;s.switchAccount();finish();
 await assert.rejects(pending,/계정/);assert.equal(s.child.handlers.get('notes:files:reply').size,0);
});
