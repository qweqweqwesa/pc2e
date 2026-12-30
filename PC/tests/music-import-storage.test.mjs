import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
let sequence=0;
async function fixture(){
 const state={epoch:'one',events:[],chunks:[],write:null,finish:null};globalThis.__importStorage=state;
 const built=await build({stdin:{contents:'export {saveNativeTrack,cancelNativeImports} from "./src/core/music-storage";',loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,format:'esm',plugins:[{name:'storage-ports',setup(b){b.onResolve({filter:/^\.\/repository$|\/desktop$|@tauri-apps/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path.endsWith('repository')?'export const repository={session:()=>({epoch:globalThis.__importStorage.epoch})};':a.path.endsWith('desktop')?'export const isDesktop=true;':a.path.includes('plugin-fs')?`export async function open(){const f=globalThis.__importStorage;f.events.push('open');return {async write(bytes){f.events.push('write');if(f.write)return f.write(bytes);f.chunks.push(bytes.slice());return bytes.length;},async close(){f.events.push('close');}};}`:`export const convertFileSrc=x=>x;export async function invoke(cmd,args){const f=globalThis.__importStorage;f.events.push({cmd,args});if(cmd==='music_import_begin')return {token:'token',tempPath:'stage'};if(cmd==='music_import_finish')return f.finish?.();if(cmd==='music_import_abort')f.abort?.();}`,loader:'js'}));}}]});
 const module=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n//'+sequence++).toString('base64'));return {state,...module};
}
const file=()=>new File([new Uint8Array(2*1024*1024).fill(37)],'song.mp3');
const command=(state,name)=>state.events.findIndex(e=>e?.cmd===name);
test('staged copy closes before finish and sends the session captured before async module loading',async()=>{
 const f=await fixture(),source=file(),original=Buffer.from(await source.arrayBuffer());const saving=f.saveNativeTrack({id:'track'},source);f.state.epoch='two';await saving;
 assert.equal(f.state.events[command(f.state,'music_import_begin')].args.session,'one');assert.ok(f.state.events.indexOf('close')<command(f.state,'music_import_finish'));assert.deepEqual(Buffer.concat(f.state.chunks),original);assert.deepEqual(Buffer.from(await source.arrayBuffer()),original);assert.equal(command(f.state,'music_import_abort'),-1);
});
test('copy write failure closes the handle and aborts without finalizing',async()=>{
 const f=await fixture();f.state.write=()=>{throw Error('disk full')};await assert.rejects(f.saveNativeTrack({id:'track'},file()),/disk full/);assert.ok(f.state.events.indexOf('close')<command(f.state,'music_import_abort'));assert.equal(command(f.state,'music_import_finish'),-1);
});
test('cancelling the active native finish rejects promptly and no finished token remains active',async()=>{
 const f=await fixture();let started=false;f.state.finish=()=>new Promise((_,reject)=>{started=true;f.state.abort=()=>reject(Error('cancelled'));});const saving=f.saveNativeTrack({id:'track'},file());const failure=assert.rejects(saving,/cancelled/);
 for(let n=0;n<50&&!started;n++)await new Promise(r=>setImmediate(r));assert.equal(started,true);f.cancelNativeImports();await failure;const count=f.state.events.length;f.cancelNativeImports();await new Promise(r=>setImmediate(r));assert.equal(f.state.events.length,count);
});
