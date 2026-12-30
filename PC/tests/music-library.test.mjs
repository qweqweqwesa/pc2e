import test from 'node:test';import assert from 'node:assert/strict';import {browseMusicTracks,groupMusicAlbums,compareMusicText,compareMusicName,sortMusicAlbums,trackTitle,matchesMusicTrack,normalizeMusicSearch} from '../src/lib/music-library.ts';
test('album grouping preserves album artist identity, track order, artwork and latest addition without mutating tracks',()=>{const tracks=[{id:'b',name:'B',album:'Same',albumArtist:'one',trackNumber:2,addedAt:'2026-10-28'},{id:'a',name:'A',album:'Same',albumArtist:'one',trackNumber:1,artwork:'cover',addedAt:'2026-10-27'},{id:'c',name:'C',album:'Same',albumArtist:'two'}];const groups=groupMusicAlbums(tracks);assert.equal(groups.length,2);assert.deepEqual(groups[0].tracks.map(t=>t.id),['a','b']);assert.equal(groups[0].artwork,'cover');assert.equal(groups[0].added,'2026-10-28');assert.equal(tracks[0].id,'b');});

test('shared Korean collators preserve the previous text and numeric title order',()=>{
 const names=['곡 10','곡 2','앨범','앨범 1','음악','노래!','가수','A','a','A10','A2','あ','가','가나','가','é','e',''];
 assert.deepEqual([...names].sort(compareMusicText),[...names].sort((a,b)=>a.localeCompare(b,'ko')));
 assert.deepEqual([...names].sort(compareMusicName),[...names].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true})));
});

test("song columns sort by displayed title, album and numeric duration", () => {
  const tracks = [
    { id: "a", name: "", fileName: "노래 10.flac", album: "앨범 2", duration: 60 },
    { id: "b", name: "노래 2", album: "앨범 10", duration: 9 },
  ];
  const order = (sort, descending) =>
    browseMusicTracks(tracks, "songs", {}, "", "", sort, descending).map((track) => track.id);
  assert.deepEqual(order("title"), ["b", "a"]);
  assert.deepEqual(order("album"), ["a", "b"]);
  assert.deepEqual(order("duration"), ["b", "a"]);
  assert.deepEqual(order("duration", true), ["a", "b"]);
  assert.deepEqual(tracks.map((track) => track.id), ["a", "b"]);
});

test("filtering pre-sorted albums preserves search order for every browse sort", () => {
 const tracks = [
   { id:"a", name:"First", album:"Album 10", artist:"B", addedAt:"2026-11-01" },
   { id:"b", name:"Other", album:"Album 2", artist:"A", addedAt:"2026-11-02" },
   { id:"c", name:"First", album:"Album 3", artist:"C", addedAt:"2026-11-03" },
 ];
 const albums = groupMusicAlbums(tracks);
 const match = album => album.tracks.some(track => track.name === "First");
 for (const sort of ["recent","artist","title"]) {
   const preSorted = sortMusicAlbums(albums,sort);
   assert.deepEqual(preSorted.filter(match),sortMusicAlbums(albums.filter(match),sort));
 }
 assert.deepEqual(albums.map(album=>album.name),["Album 10","Album 2","Album 3"]);
});

test("display titles preserve song text and use a file basename for blank tags", () => {
  assert.equal(trackTitle({ name: "  01. 서울\r\n밤 ", fileName: "else.flac" }), "01. 서울 밤");
  assert.equal(trackTitle({ name: "\t", externalFile: { relativePath: "Disc 2\\02. 새벽.flac" } }), "02. 새벽");
  assert.equal(trackTitle({ name: "", fileName: ".hidden" }), ".hidden");
  assert.equal(trackTitle({ name: "" }), "제목 없는 곡");
});

test("library search finds the displayed title even with missing tags or extra whitespace", () => {
  const tagged = { name: " Café\n  서울 ", artist: "Björk" };
  const missing = { name: "\t", fileName: "02. 새벽.flac" };
  assert.ok(matchesMusicTrack(tagged, normalizeMusicSearch("ＣＡＦＥ 서울")));
  assert.ok(matchesMusicTrack(tagged, normalizeMusicSearch("bjork")));
  assert.ok(matchesMusicTrack(missing, normalizeMusicSearch("새벽")));
  assert.equal(matchesMusicTrack(missing, normalizeMusicSearch("flac")), false);
});
