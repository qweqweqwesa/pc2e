import test from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
const built=await build({stdin:{contents:'export * from "./src/lib/snapshot-equality"; export * from "./src/lib/music-progress";',resolveDir:process.cwd(),loader:"ts"},bundle:true,write:false,format:"esm"});
const {reuseSnapshot,equalSnapshotValue,MusicProgress}=await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].text).toString("base64"));
test("snapshot comparison retains unknown nested fields and ordering",()=>{
 const first=[{id:"n",revision:4,extra:{list:[1,{a:"old"}]}}];const same=structuredClone(first);assert.equal(reuseSnapshot(first,same),first);
 const changed=structuredClone(first);changed[0].extra.list[1].a="new";assert.notEqual(reuseSnapshot(first,changed),first);
 assert.equal(equalSnapshotValue({a:undefined},{}),false);assert.equal(equalSnapshotValue([1,2],[2,1]),false);assert.equal(equalSnapshotValue(new Date(0),new Date(0)),false);
 const second={id:"m"};assert.notEqual(reuseSnapshot([...first,second],[second,...first]),first);assert.deepEqual(reuseSnapshot(first,[]),[]);
});
test("3502 unchanged records retain the collection and individual identities",()=>{
 const rows=Array.from({length:3502},(_,i)=>({id:String(i),title:"작품 "+i,extra:{tags:["보존"]}}));assert.equal(reuseSnapshot(rows,structuredClone(rows)),rows);
 const next=structuredClone(rows);next[1750].title="수정";const result=reuseSnapshot(rows,next);assert.notEqual(result,rows);assert.equal(result[1749],rows[1749]);assert.notEqual(result[1750],rows[1750]);assert.equal(result[1751],rows[1751]);
});
test("player clock supports seek/reset without notifying unrelated subscribers or leaking subscriptions",()=>{
 const clock=new MusicProgress();let calls=0;const off=clock.subscribe(()=>calls++);
 for(const value of [0,NaN,Infinity,-1])clock.publish(value);assert.equal(calls,0);
 clock.publish(2);clock.publish(2);clock.publish(1);clock.publish(0);assert.equal(calls,3);assert.equal(clock.getSnapshot(),0);
 off();clock.publish(3);assert.equal(calls,3);assert.equal(clock.getSnapshot(),3);
});
