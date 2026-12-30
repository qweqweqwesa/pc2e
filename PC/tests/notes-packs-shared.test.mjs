import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import {readFile} from "node:fs/promises";
async function moduleFor(path) {
 const {outputFiles}=await build({entryPoints:[path],bundle:true,write:false,format:"esm",jsx:"automatic"});
 return import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].contents).toString("base64"));
}
test("first-line preview never mutates titles or exposes a locked body",async()=>{
 const {createNote,noteSummary}=await moduleFor("src/lib/model.ts");
 const n=createNote();
 assert.equal(n.title,"");
 n.body="\n  회의  \r\n둘째 줄";
 assert.deepEqual(noteSummary(n),{title:"회의",preview:"둘째 줄"});
 assert.equal(n.title,"");
 assert.equal(noteSummary({...n,title:"새 메모"}).title,"새 메모");
 assert.deepEqual(noteSummary({...n,locked:{}}),{title:"잠긴 메모",preview:""});
});
test("offline pack installs without map, preserves identity on update and rejects invalid capabilities",async()=>{
 const db=new Map();
 const saved=["window","localStorage"].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
 try {
  Object.defineProperty(globalThis,"window",{configurable:true,value:{confirm:()=>true}});
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)}});
  const {installFeature,listFeatures}=await moduleFor("src/modules/FeaturePacks.tsx");
  const sample=JSON.parse(await readFile("../Packs/Daily.apack","utf8"));
  const upload=p=>installFeature(new File([JSON.stringify(p)],"test.apack"));
  await upload(sample);
  assert.equal(listFeatures()[0].items[1].counter,true);
  await assert.rejects(upload(sample));
  await upload({...sample,version:2});
  assert.equal(listFeatures().length,1);
  assert.equal(listFeatures()[0].version,2);
  await assert.rejects(upload({...sample,version:3,items:[{id:"a",title:"a",counter:"yes"}]}));
  await assert.rejects(upload({...sample,version:3,items:[{id:"a",title:"a",url:"file:///bad"}]}));
 } finally {for(const [k,d] of saved){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]}}
});
