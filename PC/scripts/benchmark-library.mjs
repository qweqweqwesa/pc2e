import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {groupMusicAlbums} from '../src/lib/music-library.ts';
const tracks=Array.from({length:10000},(_,i)=>({id:String(i),name:`Track ${i}`,album:`Album ${i%1000}`,artist:'Artist',trackNumber:Math.floor(i/1000),addedAt:'2026-10-28'}));
const key=t=>JSON.stringify([t.album,t.albumArtist||t.artist||'']);
function baseline(){return [...new Set(tracks.map(key))].map(k=>{const items=tracks.filter(t=>key(t)===k).sort((a,b)=>(a.disc??1)-(b.disc??1)||(a.trackNumber??0)-(b.trackNumber??0)||a.name.localeCompare(b.name,'ko'));return {key:k,tracks:items,name:items[0].album,artist:items[0].albumArtist||items[0].artist,artwork:items.find(t=>t.artwork)?.artwork,added:items.reduce((latest,t)=>t.addedAt&&t.addedAt>latest?t.addedAt:latest,'')};});}
const measure=f=>{const start=performance.now();const result=f();return {ms:performance.now()-start,result};};
const old=measure(baseline),updated=measure(()=>groupMusicAlbums(tracks));assert.deepEqual(updated.result,old.result);
console.log(JSON.stringify({tracks:10000,albums:1000,baselineGroupingMs:old.ms,newGroupingMs:updated.ms,ratio:old.ms/updated.ms,scope:'single synthetic grouping call; excludes UI, I/O, Windows and playback',equalResults:true}));
