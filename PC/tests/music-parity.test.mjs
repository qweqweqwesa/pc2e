import test from 'node:test';
import assert from 'node:assert/strict';
import {File} from 'node:buffer';
import {parseLyrics,activeLyric,readLyricFile} from '../src/lib/music-lyrics.ts';
import {emptyPlayback,toggleQueueShuffle,restorePlayback,queueNext} from '../src/lib/music-queue.ts';
import {browseMusicTracks,groupMusicAlbums} from '../src/lib/music-library.ts';
import {isRichDocument,richText} from '../src/lib/rich-document.ts';
import {validateTrackPatch,mergeTrackPatch} from '../src/lib/music-edit.ts';
import {audioSettings} from '../src/lib/music-audio.ts';
test('LRC handles multiple timestamps, stable ties, offsets and binary seek boundaries',()=>{
 const lines=parseLyrics('[ar:artist]\n[offset:-500]\n[00:02.00][00:04.50]반복\n[00:02.00]두 번째\n[01:00.00]끝');
 assert.deepEqual(lines.map(l=>[l.time,l.text]),[[1.5,'반복'],[1.5,'두 번째'],[4,'반복'],[59.5,'끝']]);
 assert.equal(activeLyric(lines,1.4),null);assert.equal(activeLyric(lines,1.5),1);assert.equal(activeLyric(lines,4),2);assert.equal(activeLyric(lines,Infinity),null);
 assert.deepEqual(parseLyrics(' \n'),[]);assert.equal(parseLyrics('[Chorus]\n가사')[0].text,'[Chorus]');
 assert.equal(activeLyric(parseLyrics('일반 가사'),10),null);
});
test('lyric files decode UTF-16 BOM and reject oversize/invalid bytes without partial text',async()=>{
 const text='[00:01]가사',bytes=Buffer.from('\ufeff'+text,'utf16le');
 assert.equal(await readLyricFile(new File([bytes],'sample.lrc')),text);
 await assert.rejects(readLyricFile(new File([new Uint8Array(1000001)],'large.lrc')));
 await assert.rejects(readLyricFile(new File([new Uint8Array([255])],'bad.lrc')));
});
test('shuffle restores occurrence order, retaining inserted entries and excluding removals',()=>{
 const entries=['a','b','b','c'].map((trackId,i)=>({id:String(i),trackId}));
 const base={...emptyPlayback(),entries,index:0};
 const shuffled=toggleQueueShuffle(base,()=>0);
 const removed={...shuffled,entries:shuffled.entries.filter(e=>e.id!=='2').concat({id:'new',trackId:'d'})};
 assert.deepEqual(toggleQueueShuffle(removed).entries.map(e=>e.id),['0','1','3','new']);
 assert.deepEqual(base.entries,entries);
 const restored=restorePlayback(shuffled,new Set(['a','b','c']));
 assert.deepEqual(toggleQueueShuffle(restored).entries.map(e=>e.id),['0','1','2','3']);
 assert.equal(queueNext(base,-1).stop,true);
});
test('music browsing preserves album track order and manually ordered playlists at source',()=>{
 const tracks=[{id:'z',name:'번호 없음',album:'앨범',artist:'가수',genre:'Jazz',addedAt:'2026-01-01'},{id:'a',name:'첫 곡',album:'앨범',artist:'가수',trackNumber:1,genre:'Rock',addedAt:'2026-02-01'}];
 assert.deepEqual(groupMusicAlbums(tracks)[0].tracks.map(t=>t.id),['a','z']);
 const stats={z:{count:3,lastPlayed:'2026-02-01'},a:{count:5,lastPlayed:'2026-01-01'}};
 assert.deepEqual(browseMusicTracks(tracks,'listening',stats,'','','title').map(t=>t.id),['z','a']);
 assert.deepEqual(browseMusicTracks(tracks,'most-played',stats,'','','title').map(t=>t.id),['a','z']);
 assert.deepEqual(browseMusicTracks(tracks,'genres',stats,'','Jazz','title').map(t=>t.id),['z']);
 assert.deepEqual(tracks.map(t=>t.id),['z','a']);
});
test('photo documents keep a local attachment reference and reject URL/path injection',()=>{
 const node={type:'photo',attrs:{attachmentId:'a-1',label:'사진.jpg'}},doc={type:'doc',content:[node]};
 assert.equal(isRichDocument(doc),true);assert.equal(richText(doc),'[사진: 사진.jpg]');
 for(const attrs of [{...node.attrs,src:'https://example.com/secret.jpg'},{...node.attrs,fileName:'../other'},{attachmentId:'../bad',label:'사진'}])assert.equal(isRichDocument({type:'doc',content:[{...node,attrs}]}),false);
 assert.equal(isRichDocument({type:'doc',content:[{...node,content:[{type:'text',text:'hidden'}]}]}),false);
});
test('genre/year/lyrics edit keeps file identity and transition settings bound duration',()=>{
 const original={id:'a',name:'곡',album:'앨범',mediaFile:{rootId:'root',relativePath:'music.wav'}};
 const patch={genre:'Jazz',year:1998,lyrics:'[00:01]가사'};validateTrackPatch(patch);
 assert.deepEqual(mergeTrackPatch(original,patch).mediaFile,original.mediaFile);
 assert.throws(()=>validateTrackPatch({lyrics:'x'.repeat(200001)}));assert.throws(()=>validateTrackPatch({year:NaN}));
 assert.equal(audioSettings({transition:'crossfade',crossfadeSeconds:999}).crossfadeSeconds,12);
 assert.equal(audioSettings({transition:'crossfade',crossfadeSeconds:NaN}).crossfadeSeconds,4);
});
