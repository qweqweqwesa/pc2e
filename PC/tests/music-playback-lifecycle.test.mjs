// Controlled media/storage and hook scheduling; not React DOM, a decoder, or Windows.
import test,{after} from 'node:test';import assert from 'node:assert/strict';
import {build} from 'esbuild';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';
const temporary=await mkdtemp(join(tmpdir(),'archive-player-test-'));after(()=>rm(temporary,{recursive:true,force:true}));
const modules={
 jsx:`export const Fragment=Symbol.for("react.fragment");export const jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;`,
 memory:`export const memory={tracks:['a','b','c'].map(id=>({id,name:id,album:'test',duration:6})),saved:new Map(),releases:[],fades:[],notices:[]};`,
 react:`let active;const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
 export function useRef(value){const r=active,i=r.index++;return (r.slots[i]??={current:value});}
 export function useState(initial){const r=active,i=r.index++;if(!r.slots[i])r.slots[i]={value:typeof initial==='function'?initial():initial};return [r.slots[i].value,value=>{if(r.dead)return;const next=typeof value==='function'?value(r.slots[i].value):value;if(!Object.is(next,r.slots[i].value)){r.slots[i].value=next;r.schedule();}}];}
 export function useCallback(fn,deps){const r=active,i=r.index++,old=r.slots[i];if(!old||!same(old.deps,deps))r.slots[i]={fn,deps};return r.slots[i].fn;}
 export function useEffect(fn,deps){const r=active,i=r.index++,old=r.slots[i];if(!old||!same(old.deps,deps))r.pending.push({i,fn,deps,cleanup:old?.cleanup});}
 export function createRunner(hook,commit){const r={slots:[],index:0,pending:[],queued:false,dead:false,value:null,schedule(){if(r.queued||r.dead)return;r.queued=true;queueMicrotask(()=>{r.queued=false;if(!r.dead)r.render();});},render(){r.index=0;r.pending=[];active=r;r.value=hook();active=null;commit(r.value);const effects=r.pending;r.pending=[];for(const e of effects)e.cleanup?.();for(const e of effects)r.slots[e.i]={deps:e.deps,cleanup:e.fn()};},dispose(){r.dead=true;for(const s of r.slots)s?.cleanup?.();}};r.render();return r;}`,
 desktop:`export const isDesktop=false;`,artwork:`export async function thumbnailFromPictures(){}`,meter:`export const hasMeterConsumers=()=>false;export const subscribeMeterDemand=()=>()=>{};`,data:`import {memory} from "memory";export const getDataStatus=()=>({ready:true,epoch:memory.epoch??"test"});export const flushData=async()=>{await memory.beforeFlush?.();};export const beginExternalWrite=()=>()=>{};export const subscribeDataStatus=()=>()=>{};`,
 repository:`import {memory} from 'memory';export const repository={session:()=>({epoch:memory.epoch??'test',uid:null}),async list(kind){return kind==='play_history'?[...memory.saved.values()]:[];},async put(kind,data,expected=0){const value={id:data.id,data,revision:expected+1};memory.saved.set(data.id,value);return value;},async remove(){await memory.beforeRemove?.();}};`,
 tracks:`import {memory} from 'memory';export async function readTracks(){await memory.beforeReadTracks?.();return memory.tracks;}export const putTrack=async track=>{if(memory.importFail===track.name)throw Error("disk full");memory.tracks.push(track);};export const patchPreviewTracks=async()=>{};export async function removePreviewTrack(track){await memory.beforeDelete?.();memory.tracks=memory.tracks.filter(item=>item.id!==track.id);}`,
 storage:`import {memory} from 'memory';export async function trackSource(track){if(memory.unavailable?.has(track.id))throw Error("missing file");let closed=false;return {url:'memory:'+track.id,release(){if(!closed){closed=true;memory.releases.push(track.id);}}};}export async function recordPlay(){}export function cancelNativeImports(){}export async function saveNativeTrack(){}export async function removeNativeTrack(){}`,
 engine:`import {memory} from 'memory';export const needsAudioGraph=()=>false;export class MusicAudioEngine {update(){}async setOutput(id){await memory.beforeOutput?.(id);}async resume(){}suspend(){}close(){}fade(from,to,seconds=0){memory.fades.push({from,to,seconds});}}`,
};
modules.metadata=`import {memory} from 'memory';export async function parseBlob(file){memory.parseStarted=true;if(memory.parseGate)await memory.parseGate;return {common:{title:"태그 "+file.name,album:"가져오기 검사",artist:"가수",disk:{no:1},track:{no:2}},format:{duration:10}};}export const selectCover=()=>undefined;`;
modules.react += `export function useMemo(fn,deps){const r=active,i=r.index++,old=r.slots[i];if(!old||!same(old.deps,deps))r.slots[i]={deps,value:fn()};return r.slots[i].value;}`;
modules.noteStore=`import {memory} from "memory";export const importNotes=(notes)=>memory.restoredNotes.push(...notes);`;
const aliases=[[/\/lib\/store$/,"noteStore"],[/^\.\/repository$/,"repository"],[/^music-metadata$/,"metadata"],[/^react\/jsx-runtime$/,"jsx"],[/^react$/,'react'],[/^memory$/,'memory'],[/\/lib\/desktop$/,'desktop'],[/\/lib\/music-artwork$/,'artwork'],[/\/lib\/audio-meter$/,'meter'],[/\/core\/data-store$/,'data'],[/\/core\/repository$/,'repository'],[/\/core\/music-storage$/,'storage'],[/track-database$/,'tracks'],[/\.\/audio-engine$/,'engine']];
const outfile=join(temporary,'hook.mjs');await build({stdin:{contents:`import {useMusic} from './src/modules/music/useMusic.tsx';import {usePlaylistImport} from './src/modules/music/usePlaylistImport.ts';import {useNoteBackupRestore} from './src/modules/notes/useNoteBackupRestore.ts';import {createNote} from './src/lib/model.ts';import {createRunner} from 'react';import {memory} from 'memory';export {memory,createNote};export const restoreHarness=()=>createRunner(()=>useNoteBackupRestore(message=>memory.notices.push(message)),()=>{});export const harness=(commit,external=false)=>createRunner(()=>useMusic(message=>memory.notices.push(message),external),commit);export const playlistHarness=(save,open)=>createRunner(()=>usePlaylistImport(memory.tracks,save,open),()=>{});`,resolveDir:resolve('.'),sourcefile:'harness.tsx',loader:'tsx'},outfile,bundle:true,format:'esm',platform:'node',jsx:'automatic',plugins:[{name:'ports',setup(b){b.onResolve({filter:/.*/},args=>{for(const [pattern,name]of aliases)if(pattern.test(args.path))return {path:name,namespace:'port'};});b.onLoad({filter:/.*/,namespace:'port'},args=>({contents:modules[args.path],loader:'js'}));}}]});
const {harness,playlistHarness,restoreHarness,createNote,memory}=await import(pathToFileURL(outfile).href);globalThis.window=new EventTarget();globalThis.document=Object.assign(new EventTarget(),{hidden:false});globalThis.location={search:''};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));async function until(check,label){for(let i=0;i<150;i++){if(check())return;await delay(5);}throw Error('Timed out: '+label);}
class Media {
 paused=true;ended=false;duration=6;readyState=0;currentTime=0;volume=1;muted=false;src='';generation=0;props={};
 getAttribute(name){return name==='src'?this.src:null;}removeAttribute(name){if(name==='src')this.src='';}
 load(){const token=++this.generation;this.currentTime=0;this.ended=false;this.readyState=0;if(!this.src)return;setTimeout(()=>{if(token!==this.generation)return;this.readyState=4;this.props.onLoadedMetadata?.({currentTarget:this});},0);}
 async play(){if(memory.beforePlay)await memory.beforePlay(this.src);this.paused=false;this.ended=false;this.props.onPlay?.({currentTarget:this});}
 pause(){if(this.paused)return;this.paused=true;queueMicrotask(()=>this.props.onPause?.({currentTarget:this}));}
 time(value){this.currentTime=value;this.props.onTimeUpdate?.({currentTarget:this});}
 finish(){this.currentTime=6;this.ended=true;this.paused=true;this.props.onTimeUpdate?.({currentTarget:this});this.props.onPause?.({currentTarget:this});this.props.onEnded?.({currentTarget:this});}
}
function start(external=false){let commits=0;const media=[new Media(),new Media()];const runner=harness(music=>{commits++;music.player.props.children.forEach((element,i)=>{media[i].props=element.props;element.props.ref(media[i]);});},external);const dispose=runner.dispose;runner.dispose=()=>{media.forEach(el=>el.props={});dispose();};return {runner,media,get commits(){return commits;},get music(){return runner.value;}};}
function reset(){memory.saved.clear();for(const key of ['releases','fades','notices'])memory[key].length=0;}
test("adding several tracks next preserves order even when the queue is empty", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    h.music.enqueueTracks(memory.tracks.slice(0, 2), true);
    await until(() => h.music.queue.length === 2, "queued");
    assert.deepEqual(h.music.queue.map((entry) => entry.trackId), ["a", "b"]);
    assert.equal(h.music.current.id, "a");
    assert.equal(h.music.playing, false);
  } finally {
    h.runner.dispose();
  }
});
test("collection Play and Shuffle set the selected playback mode independently of the old queue", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(memory.tracks, 2, true);
    await until(() => h.music.shuffle && h.music.current?.id === "c", "shuffled collection");
    assert.equal(h.music.queue[0].trackId, "c");
    h.music.playTracks(memory.tracks, 0, false);
    await until(() => !h.music.shuffle && h.music.current?.id === "a", "ordered collection");
    assert.deepEqual(h.music.queue.map((entry) => entry.trackId), ["a", "b", "c"]);
  } finally {
    h.runner.dispose();
  }
});
test("collection playback skips an unreadable first song without changing the selected order", async () => {
  reset();
  const h = start();
  memory.unavailable = new Set(["a"]);
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(memory.tracks, 0, false);
    await until(() => h.music.playing && h.music.current?.id === "b", "first playable song");
    assert.deepEqual(h.music.queue.map(entry => entry.trackId), ["a", "b", "c"]);
    assert.equal(h.music.index, 1);
  } finally {
    delete memory.unavailable;
    h.runner.dispose();
  }
});
test("a delayed media play event cannot undo a user pause", async () => {
  reset();
  const h = start();
  let release;
  let requested = false;
  const gate = new Promise(resolve => { release = resolve; });
  memory.beforePlay = () => { requested = true; return gate; };
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(memory.tracks);
    await until(() => requested, "pending media play");
    h.music.pause();
    release();
    await delay(20);
    assert.equal(h.music.playing, false);
    assert.ok(h.media.every(media => media.paused));
  } finally {
    release();
    delete memory.beforePlay;
    h.runner.dispose();
  }
});
test("failed playlist deletion leaves the playlist available for retry", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    await h.music.savePlaylist({ id: "list", name: "List", trackIds: ["a"] });
    await until(() => h.music.playlists.length === 1, "playlist");
    const [playlist] = h.music.playlists;
    memory.beforeRemove = () => { throw Error("disk full"); };
    assert.equal(await h.music.deletePlaylist(playlist), false);
    assert.equal(h.music.playlists[0], playlist);
    assert.match(memory.notices.at(-1), /disk full/);
    delete memory.beforeRemove;
    assert.equal(await h.music.deletePlaylist(playlist), true);
    await until(() => h.music.playlists.length === 0, "deleted playlist");
    assert.equal(h.music.tracks.length, 3);
  } finally {
    delete memory.beforeRemove;
    h.runner.dispose();
  }
});
test("dropping tracks at an upcoming entry inserts the entire batch in order", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    const [a, b, c] = memory.tracks;
    h.music.enqueueTracks([a, c], false);
    await until(() => h.music.queue.length === 2, "initial queue");
    h.music.enqueueTracks([b, a], false, h.music.queue[1].id);
    await until(() => h.music.queue.length === 4, "inserted tracks");
    assert.deepEqual(h.music.queue.map((entry) => entry.trackId), ["a", "b", "a", "c"]);
    h.music.enqueueTracks([b], false, h.music.queue[0].id);
    await delay(10);
    assert.equal(h.music.queue.length, 4);
  } finally {
    h.runner.dispose();
  }
});
test("clearing upcoming entries checks the confirmation snapshot and preserves the current track", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    h.music.enqueueTracks(memory.tracks, false);
    await until(() => h.music.queue.length === 3, "initial queue");
    const [current, ...upcoming] = h.music.queue;
    h.music.clearUpcoming([upcoming[0].id], current.id);
    await delay(10);
    assert.equal(h.music.queue.length, 3);
    h.music.clearUpcoming(upcoming.map(entry => entry.id), current.id);
    await until(() => h.music.queue.length === 1, "cleared queue");
    assert.equal(h.music.queue[0].id, current.id);
    assert.equal(h.music.playing, false);
  } finally {
    h.runner.dispose();
  }
});
test("refresh keeps the current song playing and drops unavailable queue entries", async () => {
  reset();
  const h = start();
  const original = memory.tracks;
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(original);
    await until(() => h.music.playing && h.music.current?.id === "a", "first track");
    const media = h.media.find((el) => el.src === "memory:a");
    media.time(2);
    const generation = media.generation;
    memory.tracks = original.filter((track) => track.id !== "b").map((track) => ({ ...track }));
    await h.music.reloadLibrary();
    await until(() => h.music.queue.length === 2, "pruned queue");
    assert.deepEqual(h.music.queue.map((entry) => entry.trackId), ["a", "c"]);
    assert.equal(h.music.playing, true);
    assert.equal(media.generation, generation);
    assert.equal(media.currentTime, 2);
    h.music.step(1);
    await until(() => h.music.playing && h.music.current?.id === "c", "next available track");
  } finally {
    h.runner.dispose();
    memory.tracks = original;
  }
});
test("output changes are applied in order and only the latest selection is saved", async () => {
  reset();
  const h = start();
  const applied = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  memory.beforeOutput = async (id) => {
    if (id === "first") await gate;
    applied.push(id);
  };
  try {
    await until(() => h.music.ready, "library");
    const first = h.music.selectOutput("first");
    const latest = h.music.selectOutput("latest");
    await delay(5);
    assert.deepEqual(applied, []);
    release();
    await Promise.all([first, latest]);
    await until(() => h.music.audioSettings.outputDevice === "latest", "latest output");
    assert.deepEqual(applied, ["first", "latest"]);
  } finally {
    release();
    h.runner.dispose();
    delete memory.beforeOutput;
  }
});
test("a pending library refresh preserves a track selected during the refresh", async () => {
  reset();
  const h = start();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(memory.tracks);
    await until(() => h.music.playing && h.music.current?.id === "a", "first track");
    memory.beforeReadTracks = () => gate;
    const refresh = h.music.reloadLibrary();
    h.music.playIndex(1);
    await until(() => h.music.playing && h.music.current?.id === "b", "second track");
    const media = h.media.find((el) => el.src === "memory:b");
    media.time(3);
    const generation = media.generation;
    release();
    await refresh;
    await delay(10);
    assert.equal(media.generation, generation);
    assert.equal(media.currentTime, 3);
    assert.equal(h.music.playing, true);
  } finally {
    release();
    h.runner.dispose();
    delete memory.beforeReadTracks;
  }
});
test("a rejected play request from the previous track leaves current playback alone", async () => {
  reset();
  const h = start();
  let rejectOld, requested = false;
  const pending = new Promise((_, reject) => { rejectOld = reject; });
  memory.beforePlay = (src) => {
    if (src !== "memory:a") return;
    requested = true;
    return pending;
  };
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(memory.tracks);
    await until(() => requested, "first playback request");
    h.music.playIndex(1);
    await until(() => h.music.playing && h.music.current?.id === "b", "second track playing");
    rejectOld(new DOMException("old request interrupted", "AbortError"));
    await delay(10);
    assert.equal(h.music.playing, true);
    assert.ok(h.media.some((el) => el.src === "memory:b" && !el.paused));
    assert.deepEqual(memory.notices, []);
  } finally {
    h.runner.dispose();
    delete memory.beforePlay;
  }
});
test("an unsupported decoder rejection skips to the next queued track", async () => {
  reset();
  const h = start();
  memory.beforePlay = (src) => {
    if (src === "memory:b") throw new DOMException("unreadable", "NotSupportedError");
  };
  try {
    await until(() => h.music.ready, "library");
    h.music.setAudioSettings({ ...h.music.audioSettings, transition: "off" });
    h.music.playTracks(memory.tracks);
    await until(() => h.music.playing && h.music.current?.id === "a", "first track");
    h.media.find((el) => el.src === "memory:a").finish();
    await until(() => h.music.playing && h.music.current?.id === "c", "third track");
    assert.deepEqual(h.music.queue.map((entry) => entry.trackId), ["a", "b", "c"]);
  } finally {
    h.runner.dispose();
    delete memory.beforePlay;
  }
});
test("deleting a track preserves the new track selected while deletion was pending", async () => {
  reset();
  const h = start();
  const original = memory.tracks;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  memory.beforeDelete = () => gate;
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(original);
    await until(() => h.music.playing && h.music.current?.id === "a", "first track");
    const deleting = h.music.removeTrack(original[0], false);
    h.music.playIndex(1);
    await until(() => h.music.playing && h.music.current?.id === "b" && h.music.duration === 6, "second track");
    const active = h.media.find((el) => el.src === "memory:b");
    active.time(3);
    release();
    assert.equal(await deleting, true);
    await until(() => h.music.queue.length === 2, "queue updated");
    assert.equal(h.music.current.id, "b");
    assert.equal(h.music.duration, 6);
    assert.equal(h.music.progress, 3);
  } finally {
    release();
    h.runner.dispose();
    memory.tracks = original;
    delete memory.beforeDelete;
  }
});
test("automatic advance skips an unavailable track and keeps the original queue", async () => {
  reset();
  const h = start();
  memory.unavailable = new Set(["b"]);
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(memory.tracks);
    await until(() => h.music.playing && h.music.current?.id === "a", "first track");
    h.media.find((el) => el.src === "memory:a").finish();
    await until(() => h.music.playing && h.music.current?.id === "c", "third track");
    assert.deepEqual(h.music.queue.map((entry) => entry.trackId), ["a", "b", "c"]);
  } finally {
    h.runner.dispose();
    delete memory.unavailable;
  }
});
test("manual skips at the ends keep the current track playing", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks([memory.tracks[0]]);
    await until(() => h.music.playing, "play");
    const active = h.media.find((el) => !el.paused);
    active.time(2);
    h.music.step(1);
    await delay(5);
    assert.equal(active.currentTime, 2);
    assert.equal(h.music.playing, true);
    h.music.step(-1);
    await delay(5);
    assert.equal(active.currentTime, 0);
    assert.equal(h.music.playing, true);
    active.finish();
    await until(() => !h.music.playing, "natural end stops playback");
  } finally {
    h.runner.dispose();
  }
});
test("a seek during source loading survives metadata and cannot spill into the next queue entry", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    h.music.enqueueTracks(memory.tracks, false);
    await new Promise(resolve => queueMicrotask(resolve));
    const first = h.music;
    assert.equal(first.current?.id, "a");
    assert.equal(h.media[0].readyState, 0);
    first.seek(2.5);
    await until(() => h.media[0].readyState === 4, "metadata");
    assert.equal(h.media[0].currentTime, 2.5);
    assert.equal(h.music.progress, 2.5);
    h.music.step(1);
    await until(() => h.music.current?.id === "b" && h.media[0].readyState === 4, "next track");
    first.seek(4);
    assert.equal(h.media[0].currentTime, 0);
    assert.equal(h.music.progress, 0);
  } finally {
    h.runner.dispose();
  }
});
test("adding to an empty queue waits for explicit playback", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    h.music.enqueue(memory.tracks[0], true);
    await until(() => h.music.current?.id === "a" && h.media[0].readyState === 4, "queued");
    assert.ok(h.media.every((el) => el.paused));
    h.music.toggle();
    await until(() => h.music.playing, "explicit playback");
  } finally {
    h.runner.dispose();
  }
});
test("the current queue row pauses and resumes without resetting position", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    h.music.playTracks(memory.tracks);
    await until(() => h.music.playing, "play");
    const active = h.media.find((el) => !el.paused);
    active.time(2);
    const id = h.music.queue[h.music.index].id;
    h.music.activateQueueEntry(id);
    await until(() => !h.music.playing, "pause from queue");
    assert.equal(active.currentTime, 2);
    h.music.activateQueueEntry(id);
    await until(() => h.music.playing, "resume from queue");
    assert.equal(active.currentTime, 2);
  } finally {
    h.runner.dispose();
  }
});
test("queue edits target occurrences and ignore a removed drag source", async () => {
  reset();
  const h = start();
  try {
    await until(() => h.music.ready, "library");
    const [a, b, c] = memory.tracks;
    h.music.playTracks([a, b, c, b]);
    await until(() => h.music.playing, "play");
    const [, firstB, cEntry, secondB] = h.music.queue;
    h.music.removeQueued(firstB.id);
    await until(() => h.music.queue.length === 3, "removed first occurrence");
    h.music.reorderQueue(firstB.id, secondB.id);
    await delay(5);
    assert.deepEqual(h.music.queue.slice(1).map((entry) => entry.id), [cEntry.id, secondB.id]);
    h.music.reorderQueue(secondB.id, cEntry.id);
    await until(() => h.music.queue[1].id === secondB.id, "moved second occurrence");
  } finally {
    h.runner.dispose();
  }
});
test('paused transport and stored position restore never start audio',async()=>{reset();const h=start();try{await until(()=>h.music.ready,'library');h.music.playTracks(memory.tracks);await until(()=>h.music.playing,'play');h.music.pause();await until(()=>!h.music.playing,'pause');h.music.step(1);await until(()=>h.music.current?.id==='b'&&h.media.some(el=>el.src==='memory:b'&&el.readyState===4),'next');assert.equal(h.music.playing,false);assert.ok(h.media.every(el=>el.paused));h.music.seek(2.25);await delay(30);h.music.pause();await delay(20);}finally{h.runner.dispose();}const restored=start();try{await until(()=>restored.music.ready&&restored.music.current?.id==='b','restore');await delay(30);assert.equal(restored.music.playing,false);assert.equal(restored.music.progress,2.25);assert.ok(restored.media.every(el=>el.paused));}finally{restored.runner.dispose();}});
test('ended pause event preserves prepared next source',async()=>{reset();const h=start();try{await until(()=>h.music.ready,'library');h.music.playTracks(memory.tracks);await until(()=>h.music.playing,'play');await until(()=>h.media[1].src==='memory:b'&&h.media[1].readyState===4,'preload');h.media[0].finish();await until(()=>h.music.current?.id==='b'&&h.music.playing,'advance');assert.equal(h.media[1].src,'memory:b');assert.ok(memory.releases.includes('a'));assert.equal(h.music.index,1);}finally{h.runner.dispose();}});
test('crossfade owns two decks; volume and pause affect both',async()=>{reset();const h=start();try{await until(()=>h.music.ready,'library');h.music.setAudioSettings({...h.music.audioSettings,transition:'crossfade',crossfadeSeconds:1});h.music.playTracks(memory.tracks);await until(()=>h.music.playing,'play');await until(()=>h.media[1].readyState===4,'preload');h.media[0].time(5.1);await until(()=>h.music.current?.id==='b'&&!h.media[1].paused,'crossfade');await delay(5);assert.equal(h.media[0].paused,false);assert.ok(memory.fades.some(f=>f.from===1&&f.to===0&&f.seconds>0));h.music.setVolume(0);await delay(5);assert.equal(h.media[0].volume,0);assert.equal(h.media[1].volume,0);h.music.pause();await until(()=>h.media.every(el=>el.paused),'pause both');assert.equal(h.music.playing,false);}finally{h.runner.dispose();}});
test('stop after this track suppresses preparation and advance',async()=>{reset();const h=start();try{await until(()=>h.music.ready,'library');h.music.stopAfterCurrentTrack();h.music.playTracks(memory.tracks);await until(()=>h.music.playing,'play');await delay(20);assert.equal(h.media[1].src,'');h.media[0].finish();await until(()=>!h.music.playing,'stop');assert.equal(h.music.current.id,'a');assert.equal(h.music.index,0);}finally{h.runner.dispose();}});

test('normal playback ticks update the progress subscriber without rerendering the parent hook',async()=>{reset();const h=start();try{await until(()=>h.music.ready,'library');h.music.playTracks(memory.tracks);await until(()=>h.music.playing&&h.media[1].readyState===4,'prepared');await delay(30);const before=h.commits;let ticks=0;const off=h.music.progressClock.subscribe(()=>ticks++);h.media[0].time(1.25);await delay(30);assert.equal(h.music.progress,1.25);assert.equal(ticks,1);assert.equal(h.commits,before);off();}finally{h.runner.dispose();}});
test('linked remote player still receives current progress through parent updates',async()=>{reset();const h=start(true);try{await until(()=>h.music.ready,'library');h.music.playTracks(memory.tracks);await until(()=>h.music.playing&&h.media[1].readyState===4,'prepared');await delay(30);const before=h.commits;h.media[0].time(1.25);await delay(30);assert.equal(h.music.progress,1.25);assert.ok(h.commits>before);}finally{h.runner.dispose();}});

test('real import hook preserves parsed tags, selection order and guards immediate duplicate calls',async()=>{reset();const before=[...memory.tracks];const h=start();try{await until(()=>h.music.ready,'library');const files=['first.mp3','second.mp3'].map(name=>new File([new Uint8Array(16)],name));const importing=h.music.importFiles(files);await h.music.importFiles(files);await importing;await delay(5);assert.equal(memory.tracks.length,before.length+2);assert.deepEqual(memory.tracks.slice(-2).map(t=>t.name),['태그 first.mp3','태그 second.mp3']);assert.equal(h.music.tracks.at(-1).trackNumber,2);assert.equal(h.music.importError,'');assert.equal(h.music.importProgress.done,2);assert.equal(h.music.importing,false);}finally{h.runner.dispose();memory.tracks=before;}});
test('real import hook retains the first committed file when the second write fails',async()=>{reset();const before=[...memory.tracks];memory.importFail='태그 second.mp3';const h=start();try{await until(()=>h.music.ready,'library');await h.music.importFiles(['first.mp3','second.mp3','third.mp3'].map(name=>new File([new Uint8Array(16)],name)));await delay(5);assert.equal(memory.tracks.length,before.length+1);assert.equal(memory.tracks.at(-1).name,'태그 first.mp3');assert.match(h.music.importError,/disk full/);assert.match(h.music.importError,/1곡은 유지/);assert.equal(h.music.importing,false);}finally{h.runner.dispose();memory.tracks=before;delete memory.importFail;}});

test('unmount cancels speculative imports without committing files or keeping prepared audio sources',async()=>{reset();const before=[...memory.tracks];let release;memory.parseStarted=false;memory.parseGate=new Promise(resolve=>{release=resolve});const h=start();try{await until(()=>h.music.ready,'library');h.music.playTracks(memory.tracks);await until(()=>h.music.playing&&h.media[1].readyState===4,'prepared');const importing=h.music.importFiles([new File([new Uint8Array(16)],'unused.mp3')]);await until(()=>memory.parseStarted,'tags');h.runner.dispose();release();await importing;assert.equal(memory.tracks.length,before.length);assert.ok(memory.releases.includes('a'));assert.ok(memory.releases.includes('b'));}finally{h.runner.dispose();release();memory.tracks=before;delete memory.parseGate;delete memory.parseStarted;}});

test("a library mutation cannot start in the same render as a music import", async () => {
  reset();
  const before = [...memory.tracks];
  const h = start();
  let release;
  memory.parseGate = new Promise((resolve) => { release = resolve; });
  try {
    await until(() => h.music.ready, "library");
    const file = new File([new Uint8Array(16)], "first.mp3");
    const importing = h.music.importFiles([file]);
    const removing = h.music.removeTrack(before[0], false);
    release();
    assert.equal(await removing, false);
    await importing;
    await until(() => !h.music.importing, "import completed");
    assert.deepEqual(memory.tracks.slice(0, before.length), before);
    assert.equal(memory.tracks.length, before.length + 1);
  } finally {
    release();
    h.runner.dispose();
    memory.tracks = before;
    delete memory.parseGate;
    delete memory.parseStarted;
  }
});

test("repeated playlist import confirmation starts only one save", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const saved = [], opened = [];
  const runner = playlistHarness(async (playlist) => {
    saved.push(playlist);
    await gate;
    return playlist.id;
  }, (id) => opened.push(id));
  try {
    const track = memory.tracks[0];
    const file = new File([JSON.stringify({
      format: "archive-playlist", version: 1, name: "Imported", tracks: [{ id: track.id, name: track.name, album: track.album, artist: "" }],
    })], "playlist.json");
    await runner.value.read(file);
    assert.equal(runner.value.error, "");
    assert.ok(runner.value.preview);
    const first = runner.value.confirm(false, () => {});
    const second = runner.value.confirm(false, () => {});
    release();
    await Promise.all([first, second]);
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].trackIds, [track.id]);
    assert.deepEqual(opened, [saved[0].id]);
  } finally {
    release();
    runner.dispose();
  }
});

test("note backup restore ignores stale reads and prevents duplicate or cross-account writes", async () => {
  reset();
  const before = createNote("Earlier file");
  const current = createNote("Latest file");
  const backup = (note) => JSON.stringify({ version: 1, notes: [note] });
  let completeRead, completeSave;
  const read = new Promise((resolve) => { completeRead = resolve; });
  const write = new Promise((resolve) => { completeSave = resolve; });
  memory.restoredNotes = [];
  memory.beforeFlush = () => write;
  const runner = restoreHarness();
  try {
    const slower = runner.value.readBackup({ size: 10, text: () => read });
    await runner.value.readBackup(new File([backup(current)], "backup.json"));
    completeRead(backup(before));
    await slower;
    assert.equal(runner.value.preview.notes[0].id, current.id);

    memory.epoch = "other-account";
    await runner.value.confirmRestore();
    assert.equal(memory.restoredNotes.length, 0);
    assert.match(memory.notices.at(-1), /계정이 변경/);

    await runner.value.readBackup(new File([backup(current)], "backup.json"));
    const first = runner.value.confirmRestore();
    const second = runner.value.confirmRestore();
    assert.deepEqual(memory.restoredNotes.map((note) => note.id), [current.id]);
    completeSave();
    await Promise.all([first, second]);
    assert.equal(runner.value.preview, null);
    assert.equal(runner.value.restoring, false);
  } finally {
    completeRead(backup(before));
    completeSave();
    runner.dispose();
    delete memory.epoch;
    delete memory.beforeFlush;
    delete memory.restoredNotes;
  }
});
