// Preference persistence only; does not claim native spellchecker or rendered UI execution.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const output=await build({entryPoints:['src/lib/note-input.ts'],bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'react-stub',setup(build){build.onResolve({filter:/^react$/},()=>({path:'react',namespace:'mock'}));build.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const useSyncExternalStore=()=>{throw Error("Hook not mounted in this test")};'}));}}]});
const {noteSpellcheck,setNoteSpellcheck}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
const values=new Map();let failure=false,events=0;
globalThis.window=new EventTarget();window.addEventListener('archive:note-input-preference',()=>events++);
globalThis.localStorage={getItem:key=>{if(failure)throw Error('unavailable');return values.get(key)??null;},setItem:(key,value)=>{if(failure)throw Error('unavailable');values.set(key,value);}};
globalThis.document=new Proxy({}, {get(){throw Error('Preference must not access the document/editor');}});
test('spellcheck defaults off and reading does not write preferences',()=>{assert.equal(noteSpellcheck(),false);assert.equal(values.size,0);assert.equal(events,0);});
test('both choices persist and notify existing editors without touching their content',()=>{setNoteSpellcheck(true);assert.equal(noteSpellcheck(),true);setNoteSpellcheck(false);assert.equal(noteSpellcheck(),false);assert.equal(events,2);assert.equal(values.size,1);});
test('unsupported stored values never enable checking',()=>{values.set('archive.notes.spellcheck','true');assert.equal(noteSpellcheck(),false);values.set('archive.notes.spellcheck','1');assert.equal(noteSpellcheck(),true);});
test('storage failure stays off and does not send a false success update',()=>{failure=true;const previous=events;assert.equal(noteSpellcheck(),false);assert.throws(()=>setNoteSpellcheck(true),/unavailable/);assert.equal(events,previous);});
