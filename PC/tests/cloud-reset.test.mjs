import test from 'node:test';
import assert from 'node:assert/strict';
import {resetPaths,deleteCloudPages} from '../src/core/cloud-reset-plan.ts';
test('cloud deletion is scoped to a validated account and fixed application collections',()=>{
 for(const uid of ['', '../other','a/b','a\u0000b','x'.repeat(129)])assert.throws(()=>resetPaths(uid));
 const paths=resetPaths('my-account');assert.equal(paths.length,9);assert.ok(paths.includes("users/my-account/musicBridge"));assert.ok(paths.includes('users/my-account/desktopV2Files'));assert.ok(paths.every(p=>p.startsWith('users/my-account/')));
});
test('cloud deletion drains multiple pages and reports only committed batches',async()=>{
 const data=new Map([['one',Array.from({length:205},(_,i)=>String(i))],['two',['last']]]);const batches=[],progress=[];
 const total=await deleteCloudPages([...data.keys()],{async list(p){return data.get(p).slice(0,100)},async remove(p,ids){batches.push(ids.length);data.set(p,data.get(p).filter(x=>!ids.includes(x)))}},()=>{},n=>progress.push(n));
 assert.equal(total,206);assert.deepEqual(batches,[100,100,5,1]);assert.deepEqual(progress,[100,200,205,206]);
});
test('an account change during listing prevents all deletion',async()=>{
 let changed=false,removed=false;
 await assert.rejects(deleteCloudPages(['one'],{async list(){changed=true;return ['a']},async remove(){removed=true}},()=>{if(changed)throw Error('account changed')},()=>{}),/account changed/);
 assert.equal(removed,false);
});
test('malformed IDs and oversized pages cannot reach the delete transport',async()=>{
 for(const ids of [['a/b'],[''],['..'],['a','a'],Array(101).fill('a')]){
  let removed=false;await assert.rejects(deleteCloudPages(['one'],{async list(){return ids},async remove(){removed=true}},()=>{},()=>{}));assert.equal(removed,false);
 }
});
test('a failed second batch retains the first batch progress for an honest partial result',async()=>{
 let page=0;const progress=[];
 await assert.rejects(deleteCloudPages(['one'],{async list(){return [String(page++)]},async remove(){if(page===2)throw Error('permission denied')}},()=>{},n=>progress.push(n)),/permission denied/);
 assert.deepEqual(progress,[1]);
});

// Exercise the real maintenance workflow against an isolated SDK transport.
const {build}=await import('esbuild');
const {fileURLToPath}=await import('node:url');
const services={
 './firebase':`export const createFirebaseAuth=async()=>globalThis.__resetTest.auth;`,
 './repository':`export const repository={session:()=>globalThis.__resetTest.session};`,
 './firebase-account':`export const disableSavedSync=async()=>{globalThis.__resetTest.events.push('pause');};`,
 './cloud-sync':`export const awaitCloudSends=async()=>{const h=globalThis.__resetTest;h.events.push('drain');await h.drain();};`,
 'firebase/storage':`export const getStorage=()=>({});export const ref=(_,path)=>({fullPath:path});export const list=async(folder,options)=>globalThis.__resetTest.list(folder,options);export const deleteObject=async item=>{globalThis.__resetTest.deletedFiles.push(item.fullPath);};`,
 'firebase/firestore':`
   export const getFirestore=()=>({});export const collection=(_,path)=>path;
   export const limit=count=>count;export const query=(path,count)=>({path,count});
   export const doc=(_,path,id)=>({path,id});
   export const waitForPendingWrites=async()=>{globalThis.__resetTest.events.push('pending');};
   export const getCountFromServer=async path=>{
     const h=globalThis.__resetTest;h.documentReads++;
     return {data:()=>({count:(h.records.get(path)||[]).length})};
   };
   export const getDocsFromServer=async ({path,count})=>{
     const h=globalThis.__resetTest;h.documentReads++;
     await h.beforeList(path,count);
     return {docs:(h.records.get(path)||[]).slice(0,count).map(id=>({id}))};
   };
   export const runTransaction=async (_,work,options)=>{
     const h=globalThis.__resetTest, removed=[];
     h.attemptLimits.push(options.maxAttempts);
     await work({delete:value=>removed.push(value)});
     await h.beforeCommit(removed);
     for(const value of removed){
       h.deletedDocuments.push(value);
       h.records.set(value.path,(h.records.get(value.path)||[]).filter(id=>id!==value.id));
     }
   };
 `,

};
const resetBundle=await build({entryPoints:[fileURLToPath(new URL('../src/core/cloud-reset.ts',import.meta.url))],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'reset-services',setup(b){b.onResolve({filter:/.*/},args=>services[args.path]?{path:args.path,namespace:'reset-test'}:undefined);b.onLoad({filter:/.*/,namespace:'reset-test'},args=>({contents:services[args.path],loader:'js'}));}}]});
let resetSerial=0;
async function resetHarness(){
 const h={auth:{app:{},currentUser:{uid:'owner'}},session:{uid:'owner',epoch:'one'},events:[],deletedFiles:[],deletedDocuments:[],documentReads:0,records:new Map(),drain:async()=>{},beforeList:async()=>{},beforeCommit:async()=>{},attemptLimits:[]};
 h.list=async folder=>({prefixes:[],items:['one.txt','two.txt'].map(name=>({fullPath:folder.fullPath+'/'+name})).filter(item=>!h.deletedFiles.includes(item.fullPath))});
 globalThis.__resetTest=h;
 const api=await import(`data:text/javascript;base64,${Buffer.from(resetBundle.outputFiles[0].text).toString('base64')}#reset-${++resetSerial}`);
 return {h,api};
}
test('Storage-only initialization pauses and drains sync, deletes owner files and never reads or deletes Firestore documents',async()=>{
 const {h,api}=await resetHarness();const preview=await api.previewCloudReset(false,true);
 assert.equal(preview.documents,0);assert.equal(preview.files,2);assert.equal(preview.storageOnly,true);
 const result=await api.resetCloudData(preview,false,()=>{});
 assert.deepEqual(result,{documents:0,files:2});assert.deepEqual(h.events,['pause','drain']);
 assert.deepEqual(h.deletedFiles,['users/owner/one.txt','users/owner/two.txt']);assert.equal(h.documentReads,0);assert.deepEqual(h.deletedDocuments,[]);
});
test('Storage-only initialization refuses files outside the verified owner prefix',async()=>{
 const {h,api}=await resetHarness();h.list=async()=>({prefixes:[],items:[{fullPath:'users/another-user/private.txt'}]});
 const preview=await api.previewCloudReset(true,true);assert.ok(preview.storageError);
 await assert.rejects(api.resetCloudData(preview,true,()=>{}));assert.deepEqual(h.deletedFiles,[]);
});
test('account changes while draining sync prevent Storage deletion',async()=>{
 const {h,api}=await resetHarness();const preview=await api.previewCloudReset(true,true);
 h.drain=async()=>{h.session={uid:'another-user',epoch:'two'};};
 await assert.rejects(api.resetCloudData(preview,true,()=>{}),/계정/);assert.deepEqual(h.deletedFiles,[]);assert.deepEqual(h.deletedDocuments,[]);
});
test('document-only cleanup still drains all document batches without listing Storage',async()=>{
 const {h,api}=await resetHarness();h.records.set('users/owner/desktopV2',['first','second']);h.records.set('users/owner/desktopV2Files',['manifest','chunk']);h.list=async()=>{throw Error('unexpected Storage request');};
 const preview=await api.previewCloudReset(false);assert.equal(preview.documents,4);
 const result=await api.resetCloudData(preview,false,()=>{});assert.deepEqual(result,{documents:4,files:0});assert.equal(h.deletedDocuments.length,4);assert.deepEqual(h.deletedFiles,[]);
});

test('Storage inventories every page and nested folder before deleting, then verifies emptiness', async () => {
 const {h,api}=await resetHarness();
 h.list=async (folder,{pageToken})=>{
  if(h.deletedFiles.length===3) return {prefixes:[],items:[]};
  assert.deepEqual(h.deletedFiles, [], 'pagination must finish before deleting any files');
  const root='users/owner';
  if(folder.fullPath===root && !pageToken) return {prefixes:[{fullPath:root+'/nested'}],items:[{fullPath:root+'/one.txt'}],nextPageToken:'next'};
  if(folder.fullPath===root) return {prefixes:[],items:[{fullPath:root+'/two.txt'}]};
  return {prefixes:[],items:[{fullPath:root+'/nested/old.txt'}]};
 };
 const preview=await api.previewCloudReset(false,true);
 assert.equal(preview.files,3);
 assert.deepEqual(await api.resetCloudData(preview,false,()=>{}),{documents:0,files:3});
 assert.deepEqual(h.deletedFiles,['users/owner/one.txt','users/owner/two.txt','users/owner/nested/old.txt']);
});
test('a repeated Storage page or a failed listing cannot partially delete the inventory', async () => {
 const {h,api}=await resetHarness();
 const preview=await api.previewCloudReset(false,true);
 h.list=async folder=>({prefixes:[],items:[{fullPath:folder.fullPath+'/one.txt'}],nextPageToken:'same'});
 await assert.rejects(api.resetCloudData(preview,false,()=>{}),/목록 페이지/);
 assert.deepEqual(h.deletedFiles,[]);
});
test('Storage reset reports files that reappear before final verification', async () => {
 const {h,api}=await resetHarness();
 h.list=async folder=>({prefixes:[],items:[{fullPath:folder.fullPath+'/still-there.txt'}]});
 const preview=await api.previewCloudReset(false,true);
 await assert.rejects(api.resetCloudData(preview,false,()=>{}),/파일이 1개 남았습니다/);
 assert.deepEqual(h.deletedFiles,['users/owner/still-there.txt']);
});

test('a lost connection after one confirmed Firestore page leaves a clean retry of the remaining records', async () => {
 const {h,api}=await resetHarness();
 const path='users/owner/desktopV2';
 h.records.set(path,Array.from({length:101},(_,i)=>'item-'+i));
 const preview=await api.previewCloudReset(false);
 h.beforeCommit=async()=>{
  if(h.deletedDocuments.length===100) throw {code:'firestore/unavailable'};
 };
 await assert.rejects(api.resetCloudData(preview,false,()=>{}),/Firestore 삭제.*연결.*기록 100개/);
 assert.deepEqual(h.records.get(path),['item-100']);
 assert.deepEqual(h.attemptLimits,[3,3]);

 h.beforeCommit=async()=>{};
 const remaining=await api.previewCloudReset(false);
 assert.equal(remaining.documents,1);
 assert.deepEqual(await api.resetCloudData(remaining,false,()=>{}),{documents:1,files:0});
 assert.equal(new Set(h.deletedDocuments.map(value=>value.id)).size,101);
 assert.deepEqual(h.records.get(path),[]);
});

test('Firestore final verification detects a record restored by another device', async () => {
 const {h,api}=await resetHarness();
 const path='users/owner/desktopV2';
 h.records.set(path,['original']);
 const preview=await api.previewCloudReset(false);
 h.beforeList=async (collection,count)=>{
  if(collection===path && count===1) h.records.set(path,['restored']);
 };
 await assert.rejects(api.resetCloudData(preview,false,()=>{}),/Firestore 잔여 데이터 확인.*기록이 남아/);
 assert.deepEqual(h.deletedDocuments,[{path,id:'original'}]);
});

test('a record that reappears in the next page is reported without a repeat delete', async () => {
 let removals=0;
 await assert.rejects(deleteCloudPages(['one'],{
  async list(){return ['same'];}, async remove(){removals++;}
 },()=>{},()=>{}),/다시 나타났습니다/);
 assert.equal(removals,1);
});

test('an old preview cannot silently expand to Storage and quota errors identify the next step', async () => {
 const {h,api}=await resetHarness();
 const preview=await api.previewCloudReset(false);
 await assert.rejects(api.resetCloudData(preview,true,()=>{}),/삭제 범위가 변경/);
 assert.deepEqual(h.events,[]);
 assert.match(api.cloudResetFailure({code:'firestore/resource-exhausted'}),/사용 한도/);
});
