import test from 'node:test';
import assert from 'node:assert/strict';
import {artworkMime,artworkSize,thumbnail,thumbnailFromPictures,ARTWORK_MAX_BYTES} from '../src/lib/music-artwork.ts';
const png=new Uint8Array([137,80,78,71,13,10,26,10]);
const jpeg=new Uint8Array([255,216,255,224]);
test('cover format follows actual bytes, including absent and aliased tag MIME',()=>{
 for(const [bytes,mime] of [[jpeg,'image/jpeg'],[png,'image/png'],[Buffer.from('GIF89a'),'image/gif'],[Buffer.from('BM'),'image/bmp'],[Buffer.from('RIFF0000WEBP'),'image/webp'],[Buffer.from('0000ftypavif'),'image/avif']])assert.equal(artworkMime(bytes),mime);
 assert.equal(artworkMime(Buffer.from('<svg onload="x"/>')),null);assert.equal(artworkMime(new Uint8Array()),null);
});
test('portrait, landscape and small covers retain original proportions without cropping or upscaling',()=>{
 assert.deepEqual(artworkSize(1200,600),{width:384,height:192});assert.deepEqual(artworkSize(600,1200),{width:192,height:384});assert.deepEqual(artworkSize(64,32),{width:64,height:32});assert.deepEqual(artworkSize(1000,1000),{width:384,height:384});
 for(const dims of [[0,5],[Infinity,5],[10000,10000]])assert.throws(()=>artworkSize(...dims));
});
async function canvasFixture(run) {
 const original={createImageBitmap:globalThis.createImageBitmap,document:globalThis.document,Image:globalThis.Image};
 const calls=[],canvas={width:0,height:0,getContext:()=>({fillStyle:'',fillRect:(...args)=>calls.push(['fill',...args]),drawImage:(...args)=>calls.push(['draw',...args])}),toDataURL:()=> 'data:image/jpeg;base64,/9j/'};
 globalThis.document={createElement:tag=>{assert.equal(tag,'canvas');return canvas;}};
 try {await run({calls,canvas});}finally {Object.assign(globalThis,original);}
}
test('thumbnail corrects MIME and draws the entire rectangular image into a proportional cache',()=>canvasFixture(async({calls,canvas})=>{
 let closed=0;globalThis.createImageBitmap=async blob=>{assert.equal(blob.type,'image/jpeg');return {width:1200,height:600,close(){closed++;}};};
 assert.match(await thumbnail(new Blob([jpeg],{type:'image/jpg'})),/^data:image\/jpeg/);assert.deepEqual([canvas.width,canvas.height],[384,192]);assert.equal(calls.find(c=>c[0]==='draw').length,6);assert.equal(closed,1);
}));
test('bad or oversized covers fail before decoding and decoded images are released on rejection',()=>canvasFixture(async()=>{
 let decodes=0,closed=0;globalThis.createImageBitmap=async()=>{decodes++;return {width:10000,height:10000,close(){closed++;}};};
 await assert.rejects(thumbnail(new Blob(['not an image'])),/지원하는 표지/);
 await assert.rejects(thumbnail(new Blob([new Uint8Array(ARTWORK_MAX_BYTES+1)])),/20MB/);assert.equal(decodes,0);
 await assert.rejects(thumbnail(new Blob([png])),/해상도/);assert.equal(closed,1);
}));
test('an unreadable preferred embedded cover falls back to another picture without trusting its MIME',()=>canvasFixture(async()=>{
 let decoded=0;globalThis.createImageBitmap=async blob=>{decoded++;if(blob.type==='image/jpeg')throw Error('bad JPEG');return {width:200,height:400,close(){}};};
 globalThis.Image=class {set src(value){if(value)queueMicrotask(()=>this.onerror?.());}};
 const bad={data:jpeg,format:'image/jpeg'},good={data:png,format:'incorrect'};
 assert.match(await thumbnailFromPictures([bad,good],bad),/^data:image\/jpeg/);assert.equal(decoded,2);
}));
test('HTML image decoder fallback revokes its URL after bitmap decoding fails',()=>canvasFixture(async()=>{
 globalThis.createImageBitmap=async()=>{throw Error('bitmap decoder unavailable');};
 globalThis.Image=class {naturalWidth=400;naturalHeight=800;set src(value){if(value)queueMicrotask(()=>this.onload?.());}};
 const revoke=URL.revokeObjectURL;let revoked=0;URL.revokeObjectURL=value=>{revoked++;revoke(value);};
 try {assert.match(await thumbnail(new Blob([png])),/^data:image\/jpeg/);assert.equal(revoked,1);}finally {URL.revokeObjectURL=revoke;}
}));
test('real MP3, FLAC and M4A tag parsers expose embedded covers to the shared thumbnail pipeline',()=>canvasFixture(async()=>{
 const {readFileSync}=await import('node:fs');const {parseBuffer,selectCover}=await import('music-metadata');
 const fixture=JSON.parse(readFileSync(new URL('./fixtures/music-artwork.json',import.meta.url),'utf8'));
 let decoded=0;globalThis.createImageBitmap=async blob=>{assert.equal(blob.type,'image/jpeg');decoded++;return {width:24,height:48,close(){}};};
 for(const file of fixture.files){
  const bytes=Buffer.from(file.data,'base64'),metadata=await parseBuffer(bytes,{mimeType:file.mime,size:bytes.length},{duration:false});
  assert.equal(metadata.common.title,'Cover format fixture',file.name);assert.ok(metadata.common.picture?.length,file.name);
  assert.match(await thumbnailFromPictures(metadata.common.picture,selectCover(metadata.common.picture)),/^data:image\/jpeg/,file.name);
 }
 assert.equal(decoded,3);
}));
