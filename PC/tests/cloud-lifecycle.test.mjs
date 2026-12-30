import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import {createNote} from "../src/lib/model.ts";
import {blobSha256} from "../src/lib/note-attachment.ts";

// Execute the production adapter; substitute only Firebase/Tauri/React boundaries.
const mocks = {
  "./firestore-files": `export const createFirestoreFiles=()=>({
    metadata: async file=>{try{const v=await globalThis.__archiveSyncTest.fileMetadata(file);return {size:v.size,sha256:v.customMetadata.sha256,fileName:v.customMetadata.fileName,owner:'account:'+v.customMetadata.owner};}catch(e){if(e.code==='storage/object-not-found')return null;throw e;}},
    upload: async (file,blob,hash,signal,progress)=>{const task=globalThis.__archiveSyncTest.fileUpload(file,blob,hash);const cancel=()=>task.cancel();signal.addEventListener('abort',cancel,{once:true});try{await new Promise((resolve,reject)=>task.on('state_changed',s=>progress(s.bytesTransferred),reject,resolve));}finally{signal.removeEventListener('abort',cancel);}},
    download:async()=>{throw Error('unexpected download');}
  });`,
  "./note-files": `
    export const noteFileOwner = session => session.uid === null ? 'guest' : 'account:'+session.uid;
    export const readNoteFileBlob = (...args) => globalThis.__archiveSyncTest.readFile(...args);
    export const cacheNoteFile = async()=>{};
    export const registerNoteFileDownloader = () => () => {};`,
  "./data-store": "export const flushData = async () => {};",
  "./firebase":
    "export const createFirebaseAuth = () => globalThis.__archiveSyncTest.auth();",
  "./repository":
    "export const repository = {session: () => globalThis.__archiveSyncTest.session, conflicts:()=>globalThis.__archiveSyncTest.conflicts(),list:(...args)=>globalThis.__archiveSyncTest.list(...args),putJournalConflictCopy:(...args)=>globalThis.__archiveSyncTest.putJournalConflictCopy(...args),resolve:(...args)=>globalThis.__archiveSyncTest.resolve(...args)};",
  "@tauri-apps/api/core":
    "export const invoke = (...args) => globalThis.__archiveSyncTest.invoke(...args);",
  "@tauri-apps/api/event":
    "export const listen = (...args) => globalThis.__archiveSyncTest.listen(...args); export const emitTo = async()=>{}; export const emit=async()=>{};",
  "@tauri-apps/api/window": "export const getCurrentWindow = () => ({label: 'main'});",
  react: "export const useSyncExternalStore = (_, read) => read();",
  "@tauri-apps/plugin-fs": `
    export const BaseDirectory = {AppData:14};
    export const open = async () => {throw Error('unexpected file open');};
    export const readFile = open, exists = open, mkdir = open, remove = open, rename = open;`,
  "firebase/storage": `
    export const getStorage = () => ({});
    export const ref = (_,path) => path;
    export const getMetadata = (...args) => globalThis.__archiveSyncTest.fileMetadata(...args);
    export const uploadBytesResumable = (...args) => globalThis.__archiveSyncTest.fileUpload(...args);
    export const getBlob = () => {throw Error('unexpected file download');};
    export const setMaxUploadRetryTime = () => {};
    export const setMaxOperationRetryTime = () => {};`,
  "firebase/firestore": `
    export class Timestamp { constructor(seconds,nanoseconds){this.seconds=seconds;this.nanoseconds=nanoseconds;} }
    export const where = (field,op,value) => ({field,op,value});
    export const query = (path,condition) => ({path,condition});
    export const getFirestore = () => ({});
    export const collection = (_, path) => path;
    export const doc = (_, path, id) => path + '/' + id;
    export const onSnapshot = (...args) => globalThis.__archiveSyncTest.watch(...args);
    export const runTransaction = (...args) => globalThis.__archiveSyncTest.transaction(...args);
    export const serverTimestamp = () => 'timestamp';`,
};
const result = await build({
  entryPoints: [
    fileURLToPath(new URL("../src/core/cloud-sync.ts", import.meta.url)),
  ],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [
    {
      name: "service-boundaries",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) =>
          mocks[args.path] ? { path: args.path, namespace: "test" } : undefined,
        );
        b.onLoad({ filter: /.*/, namespace: "test" }, (args) => ({
          contents: mocks[args.path],
          loader: "js",
        }));
      },
    },
  ],
});
const source = result.outputFiles[0].text;
let serial = 0;
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function harness() {
  const events = [],
    watches = [],
    calls = [];
  const user = { uid: "owner" };
  const h = {
    session: { uid: "owner", epoch: "session-1" },
    conflicts:async()=>[],
    resolve:async()=>{throw Error('unexpected conflict decision');},
    auth: async () => ({ currentUser: user, app:{options:{projectId:"archive-test"}} }),
    invoke: async (command) => {
      calls.push(command);
      return [];
    },
    listen: async (name, callback) => {
      const event = { name, callback, disposed: false };
      events.push(event);
      return () => {
        event.disposed = true;
      };
    },
    watch: (path, _, snapshot, error) => {
      const watch = { path, snapshot, error, disposed: false };
      watches.push(watch);
      return () => {
        watch.disposed = true;
      };
    },
    transaction: async () => {
      throw new Error("unexpected remote write");
    },
  };
  globalThis.__archiveSyncTest = h;
  globalThis.window = new EventTarget();
  const api = await import(
    `data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${++serial}`
  );
  return { h, api, events, watches, calls };
}
const snapshot = (fromCache = false) => ({
  docs: [],
  metadata: { fromCache, hasPendingWrites: false },
  docChanges: () => [],
});
test('conflict review captures both sides and sends the exact compared local and server baselines',async()=>{
 const s=await harness(),baseline={data:{id:'j',title:'local',memo:'원본',future:{keep:true}},revision:7,deleted:false};
 const remote={kind:'journal',id:'j',data:{id:'j',title:'remote',future:{keep:[1,2]}},version:crypto.randomUUID(),deleted:false,local:baseline};
 s.h.conflicts=async()=>[remote];const [review]=await s.api.syncConflicts();let sent;
 s.h.resolve=async(...args)=>{sent=args;};
 const compared={version:review.version,deleted:review.deleted,data:review.data};
 await s.api.resolveSync(review.kind,review.id,true,compared,review.local,review.reviewSession);
 assert.deepEqual(sent,['journal','j',true,{version:remote.version,deleted:false,data:remote.data},baseline]);
});
test("a reviewed journal edit is saved under a new ID even when the server deleted the original", async () => {
  const { h, api } = await harness();
  const local = {
    id: "original", title: "영화", kind: "영화", rating: 4, memo: "오프라인 편집",
    review: "기존 감상평", sourceNumber: 5, orderKey: "0:00000005",
    addedAt: "2020-01-01", updatedAt: "2020-01-02", future: { values: [1, 2] },
  };
  const conflict = {
    kind: "journal", id: local.id, deleted: true, data: { id: local.id },
    local: { data: local, revision: 2, deleted: false, version: crypto.randomUUID().toUpperCase() },
  };
  h.conflicts = async () => [conflict];
  h.list = async (kind) => {
    assert.equal(kind, "journal");
    return [{ data: { orderKey: "1:2190-01-01T00:00:00.000Z:other" } }];
  };
  let copy;
  h.putJournalConflictCopy = async (data) => {
    copy = data;
    return true;
  };
  const [review] = await api.syncConflicts();
  assert.equal(api.canCopyJournalConflict(review), true);
  await api.copyJournalConflict(review);
  assert.equal(copy.id, "journal-copy-" + conflict.local.version.toLowerCase());
  assert.deepEqual(copy, {
    id: copy.id, title: local.title, kind: local.kind, rating: local.rating,
    memo: local.memo, review: local.review, future: local.future,
    orderKey: "1:2190-01-01T00:00:00.001Z:" + copy.id,
    addedAt: "2190-01-01T00:00:00.001Z", updatedAt: "2190-01-01T00:00:00.001Z",
  });
  assert.deepEqual(await h.conflicts(), [conflict]);
  assert.equal(local.sourceNumber, 5);
});

test("journal conflict copies check the stamped payload in UTF-8 before local storage", async () => {
  const { h, api } = await harness();
  const bytes = (data) => new TextEncoder().encode(JSON.stringify(data)).length;
  const local = { id: "j", title: "영화", kind: "영화", rating: 0, future: "" };
  const review = {
    kind: "journal", id: local.id, reviewSession: h.session.epoch,
    local: { data: local, deleted: false, revision: 1, version: crypto.randomUUID() },
  };
  h.list = async () => [];
  let stored;
  let writes = 0;
  h.putJournalConflictCopy = async (data) => { stored = data; writes++; return true; };
  await api.copyJournalConflict(review);
  const available = 700000 - bytes(stored);
  local.future = "가".repeat(Math.floor(available / 3)) + "a".repeat(available % 3);
  await api.copyJournalConflict(review);
  assert.equal(bytes(stored), 700000);
  local.future += "a";
  assert.ok(bytes(local) < 700000);
  assert.ok(local.future.length < 700000);
  await assert.rejects(api.copyJournalConflict(review), /700KB/);
  assert.equal(writes, 2);
});
test("conflict copies reject trash and cannot cross an account switch while loading journal order", async () => {
  const { h, api } = await harness();
  const local = { id: "j", title: "영화", kind: "영화", rating: 0 };
  const review = {
    kind: "journal", id: local.id, reviewSession: h.session.epoch,
    local: { data: local, deleted: false, revision: 1, version: crypto.randomUUID() },
  };
  h.putJournalConflictCopy = async () => assert.fail("unexpected write");
  const trash = { ...review, local: { ...review.local, data: { ...local, deleted: true } } };
  assert.equal(api.canCopyJournalConflict(trash), false);
  await assert.rejects(api.copyJournalConflict(trash), /사본/);
  h.list = async () => {
    h.session = { uid: "different-account", epoch: "session-2" };
    return [];
  };
  await assert.rejects(api.copyJournalConflict(review), /계정/);
});
test("reopening or retrying a conflict copies each local write version at most once", async () => {
  const { h, api } = await harness();
  const stored = new Map();
  const id = "j";
  const local = { data: { id, title: "영화", kind: "영화", rating: 0 }, deleted: false, revision: 1, version: crypto.randomUUID() };
  let conflict = { kind: "journal", id, local, version: crypto.randomUUID() };
  h.conflicts = async () => [structuredClone(conflict)];
  h.list = async () => [...stored.values()].map(data => ({ data }));
  h.putJournalConflictCopy = async (data) => {
    if (stored.has(data.id)) return false;
    stored.set(data.id, data);
    return true;
  };
  const [review] = await api.syncConflicts();
  assert.deepEqual((await Promise.all([api.copyJournalConflict(review), api.copyJournalConflict(review)])).sort(), [false, true]);
  const [saved] = stored.values();
  conflict = { ...conflict, version: crypto.randomUUID() };
  h.session = { ...h.session, epoch: "reopened" };
  assert.equal(await api.copyJournalConflict((await api.syncConflicts())[0]), false);
  assert.equal(stored.get(saved.id), saved);

  conflict.local = { ...local, version: crypto.randomUUID(), revision: 2, data: { ...local.data, rating: 4 } };
  assert.equal(await api.copyJournalConflict((await api.syncConflicts())[0]), true);
  assert.deepEqual([...stored.values()].map(row => row.rating), [0, 4]);
});
test('conflict decisions and delayed reviews cannot cross account sessions or omit a local comparison',async()=>{
 const s=await harness();let calls=0;s.h.resolve=async()=>{calls++;};
 await assert.rejects(s.api.resolveSync('note','n',true,{version:'version',deleted:false,data:{id:'n'}},undefined,'session-1'),/비교/);
 s.h.session={uid:'other',epoch:'session-2'};
 await assert.rejects(s.api.resolveSync('note','n',true,{version:'version',deleted:false,data:{id:'n'}},null,'session-1'),/계정/);
 s.h.conflicts=async()=>{s.h.session={uid:'third',epoch:'session-3'};return [];};
 await assert.rejects(s.api.syncConflicts(),/계정/);assert.equal(calls,0);
});
test("a conflict choice waits for local storage but completes while upload is still pending", async () => {
  const s = await harness(), saved = deferred(), sending = deferred(), release = deferred();
  const data = createNote("kept locally");
  const item = {kind:"note",id:data.id,data,revision:2,version:crypto.randomUUID(),baseVersion:"",deleted:false};
  let pending = [], completed = false;
  s.h.invoke = async command => command === "core_sync_pending" ? pending : command === "core_sync_quarantine" ? {} : [];
  s.h.resolve = async () => { await saved.promise; pending = [item]; };
  s.h.transaction = async () => { sending.resolve(); await release.promise; pending = []; };
  try {
    await s.api.startSync();
    s.watches[0].snapshot(snapshot());
    await tick();
    const decision = s.api.resolveSync("note",item.id,false,{version:crypto.randomUUID(),data,deleted:false},
      {data,revision:1,deleted:false},"session-1").then(()=>{completed=true;});
    await tick();
    assert.equal(completed,false);
    saved.resolve();
    await sending.promise;
    await tick();
    assert.equal(completed,true);
    await decision;
  } finally {
    release.resolve();
    s.api.stopSync();
    await s.api.awaitCloudSends();
  }
});
async function fileHarness(transient=false) {
  const s=await harness(),blob=new Blob(['durable attachment']),id=crypto.randomUUID();
  const file={id,fileName:id+'.txt',name:'file.txt',mime:'text/plain',size:blob.size,sha256:await blobSha256(blob),owner:'account:owner',createdAt:new Date().toISOString()};
  const note={...createNote(),attachments:[file]};
  const item={kind:'note',id:note.id,data:note,version:crypto.randomUUID(),baseVersion:'',revision:1,deleted:false};
  const upload=deferred(),began=deferred();let acknowledged=false,transactions=0,uploaded=false,cancelled=false;
  s.h.invoke=async command=>{
    s.calls.push(command);
    if(command==='core_sync_pending')return acknowledged?[]:[item];
    if(command==='core_sync_ack')acknowledged=true;
    return [];
  };
  s.h.readFile=async()=>blob;
  s.h.fileMetadata=async()=>{
    if(!uploaded)throw Object.assign(Error('missing'),{code:'storage/object-not-found'});
    return {size:file.size,customMetadata:{fileName:file.fileName,owner:'owner',sha256:file.sha256}};
  };
  s.h.fileUpload=()=>({
    cancel(){cancelled=true;return true;},
    on(_,progress,error,complete){began.resolve();void upload.promise.then(()=>{
      if(transient)error(Object.assign(Error("interrupted"),{code:"unavailable"}));
      else if(cancelled)error(Object.assign(Error('cancelled'),{code:'storage/canceled'}));
      else {uploaded=true;progress({bytesTransferred:file.size});complete();}
    });},
  });
  s.h.transaction=async(_,callback)=>{
    if(!transient)assert.equal(uploaded,true);transactions++;
    await callback({get:async()=>({exists:()=>false}),set(){}});
  };
  await s.api.startSync();s.watches[0].snapshot(snapshot());await began.promise;
  return {...s,upload,inspect:()=>({acknowledged,transactions,uploaded,cancelled})};
}
test('attachment bytes finish before Firestore commit and acknowledgement',async()=>{
 const s=await fileHarness();
 assert.deepEqual(s.inspect(),{acknowledged:false,transactions:0,uploaded:false,cancelled:false});
 s.upload.resolve();for(let i=0;i<12&&!s.inspect().acknowledged;i++)await tick();
 assert.deepEqual(s.inspect(),{acknowledged:true,transactions:1,uploaded:true,cancelled:false});
 s.api.stopSync();
});
test("an attachment prepared across a cache transition waits for a fresh server baseline", async () => {
  const s = await fileHarness();
  try {
    s.watches[0].snapshot(snapshot(true));
    s.upload.resolve();
    await s.api.awaitCloudSends();
    await tick();
    assert.equal(s.inspect().uploaded, true);
    assert.equal(s.inspect().transactions, 0);
    assert.equal(s.inspect().acknowledged, false);
    s.watches[0].snapshot(snapshot());
    for (let i = 0; i < 12 && !s.inspect().acknowledged; i++) await tick();
    assert.equal(s.inspect().transactions, 1);
    assert.equal(s.inspect().acknowledged, true);
  } finally { s.upload.resolve(); s.api.stopSync(); }
});

test('stopping during an attachment upload cancels it and cannot commit note metadata later',async()=>{
 const s=await fileHarness();s.api.stopSync();assert.equal(s.inspect().cancelled,true);
 s.upload.resolve();for(let i=0;i<6;i++)await tick();
 assert.equal(s.inspect().transactions,0);assert.equal(s.inspect().acknowledged,false);
 assert.equal(s.api.useSyncState().running,false);
});

test("stop during authentication setup prevents a late cloud connection", async () => {
  const s = await harness(),
    auth = deferred();
  s.h.auth = () => auth.promise;
  const start = s.api.startSync();
  assert.equal(s.api.useSyncState().running, true);
  s.api.stopSync();
  auth.resolve({ currentUser: { uid: "owner" }, app:{options:{projectId:"archive-test"}} });
  await start;
  assert.equal(s.watches.length, 0);
  assert.equal(s.api.useSyncState().running, false);
});
test("account change before listener registration cancels the old setup", async () => {
  const s = await harness(),
    auth = deferred();
  s.h.auth = () => auth.promise;
  const start = s.api.startSync();
  s.h.session = { uid: "other", epoch: "session-2" };
  auth.resolve({ currentUser: { uid: "owner" }, app:{options:{projectId:"archive-test"}} });
  await start;
  assert.equal(s.watches.length, 0);
  assert.equal(s.api.useSyncState().running, false);
});
test("startup waits for the native change listener and disposes it if stopped before registration returns", async () => {
  const s = await harness(),
    listener = deferred(),
    original = s.h.listen;
  let lateDisposed = 0,
    lateCallback;
  s.h.listen = (name, callback) => {
    if (name === "core:changed") {
      lateCallback = callback;
      return listener.promise;
    }
    return original(name, callback);
  };
  const start = s.api.startSync();
  await tick();
  assert.equal(s.watches.length, 0);
  s.api.stopSync();
  listener.resolve(() => lateDisposed++);
  await start;
  const count = s.calls.length;
  lateCallback();
  await tick();
  assert.equal(lateDisposed, 1);
  assert.equal(s.calls.length, count);
  assert.equal(s.api.useSyncState().running, false);
});
test("a new sync run waits for an older in-flight send only for the same Firebase account", async () => {
  for (const sameAccount of [true,false]) {
    const s = await harness(), prepared = deferred(), finish = deferred();
    const data = createNote("prior run");
    const item = {kind:"note",id:data.id,data,revision:1,version:crypto.randomUUID(),baseVersion:"",deleted:false};
    const auth = {currentUser:{uid:"owner"},app:{options:{projectId:"archive-test"}}};
    let committed = false, acks = 0;
    s.h.auth = async () => auth;
    s.h.invoke = async command => {
      if (command === "core_sync_pending") return [item];
      if (command === "core_sync_ack") acks++;
      return command === "core_sync_quarantine" ? {} : [];
    };
    s.h.transaction = async (_,callback) => {
      await callback({get:async()=>({exists:()=>false}),set:()=>{prepared.resolve();}});
      await finish.promise;
      committed = true;
    };
    try {
      await s.api.startSync();
      s.watches[0].snapshot(snapshot());
      await prepared.promise;
      if (!sameAccount) {
        s.h.session = {uid:"other",epoch:"session-2"};
        auth.currentUser = {uid:"other"};
      }
      const restart = s.api.startSync();
      await tick();
      assert.equal(s.watches[0].disposed,true);
      assert.equal(s.watches.length,sameAccount ? 1 : 2);
      assert.equal(committed,false);
      finish.resolve();
      await restart;
      await s.api.awaitCloudSends();
      assert.equal(s.watches.length,2);
      assert.equal(s.watches[1].path,`users/${auth.currentUser.uid}/desktopV2`);
      assert.equal(acks,0);
    } finally {finish.resolve();s.api.stopSync();await s.api.awaitCloudSends();}
  }
});
test("an older failed start cannot stop a newer successful connection", async () => {
  const s = await harness(),
    old = deferred(),
    original = s.h.auth;
  s.h.auth = () => old.promise;
  const first = s.api.startSync();
  s.h.auth = original;
  await s.api.startSync();
  s.watches[0].snapshot(snapshot());
  old.reject(new Error("old initialization failure"));
  await first;
  await tick();
  assert.equal(s.watches.length, 1);
  assert.equal(s.watches[0].disposed, false);
  assert.equal(s.api.useSyncState().ready, true);
  s.api.stopSync();
});
test("native session changes dispose cloud subscriptions and stop later events", async () => {
  const s = await harness();
  await s.api.startSync();
  s.events
    .find((v) => v.name === "core:session")
    .callback({ payload: { epoch: "new-session", uid: "other" } });
  assert.equal(s.watches[0].disposed, true);
  assert.ok(s.events.every((v) => v.disposed));
  const count = s.calls.length;
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("focus"));
  await tick();
  assert.equal(s.calls.length, count);
  assert.equal(s.api.useSyncState().running, false);
});
test("adapter pauses on cached snapshots and resumes on server snapshots", async () => {
  const s = await harness();
  await s.api.startSync();
  s.watches[0].snapshot(snapshot());
  await tick();
  assert.equal(s.api.useSyncState().ready, true);
  s.watches[0].snapshot(snapshot(true));
  assert.equal(s.api.useSyncState().ready, false);
  s.watches[0].snapshot(snapshot());
  await tick();
  assert.equal(s.api.useSyncState().ready, true);
  s.api.stopSync();
});
test("terminal listener errors retain the cause and dispose all owned resources", async () => {
  const s = await harness();
  await s.api.startSync();
  s.watches[0].error({ code: "permission-denied" });
  assert.equal(s.api.useSyncState().running, false);
  assert.match(s.api.useSyncState().error, /권한/);
  assert.ok(s.events.every((v) => v.disposed));
  assert.equal(s.watches[0].disposed, true);
});
test('restored storage blocks a new sync watch until explicitly resumed',async()=>{
 const s=await harness();s.h.invoke=async command=>command==='core_backups'?{paused:true}:[];
 await assert.rejects(s.api.startSync(),/보류/);assert.equal(s.watches.length,0);assert.match(s.api.useSyncState().error,/보류/);assert.equal(s.api.useSyncState().running,false);
});

test('retry reconnects a terminated watch instead of waking a stopped engine',async()=>{
 const s=await harness();await s.api.startSync();s.watches[0].error({code:'permission-denied'});
 await s.api.retrySync();assert.equal(s.watches.length,2);assert.equal(s.watches[1].disposed,false);s.api.stopSync();
});
test('cached snapshot cannot be undone by an older server persistence completion',async()=>{
 const s=await harness(),saved=deferred();let writes=0;
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_quarantine') {if(args?.entries){writes++;await saved.promise;}return {};}
  return [];
 };
 await s.api.startSync();s.watches[0].snapshot(snapshot());await tick();assert.equal(writes,1);
 s.watches[0].snapshot(snapshot(true));saved.resolve();await tick();
 assert.equal(s.api.useSyncState().ready,false);
 s.watches[0].snapshot(snapshot());await tick();assert.equal(s.api.useSyncState().ready,true);s.api.stopSync();
});
test('quarantine storage failure prevents initialization and leaves pending writes unacknowledged',async()=>{
 const s=await harness();let acks=0;
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_quarantine') {if(args?.entries)throw Error('disk unavailable');return {};}
  if(command==='core_sync_ack')acks++;
  return [];
 };
 await s.api.startSync();s.watches[0].snapshot(snapshot());await tick();
 assert.equal(s.api.useSyncState().ready,false);assert.equal(s.api.useSyncState().running,false);assert.equal(acks,0);
 assert.match(s.api.useSyncState().error,/disk unavailable/);
});

test('production adapter receives and sends journal payloads without a Storage dependency',async()=>{
 const s=await harness();
 const data={id:'journal-native',title:'감상 기록',kind:'영화',rating:4,status:'completed',creator:'제작자',startDate:'2026-01-01',completedDate:'2026-11-05',tags:['기록'],favorite:true,review:'기존 글',future:{keep:true}};
 const item={kind:'journal',id:data.id,data,version:crypto.randomUUID(),baseVersion:'',revision:1,deleted:false};
 const received=[],commits=[];let acknowledged=false;
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_quarantine')return {};
  if(command==='core_sync_pending')return acknowledged?[]:[item];
  if(command==='core_sync_receive')received.push(args.item);
  if(command==='core_sync_ack')acknowledged=true;
  return [];
 };
 s.h.fileMetadata=()=>{throw Error('journal must not use Storage');};
 s.h.transaction=async(_,callback)=>callback({get:async()=>({exists:()=>false}),set:(_,value)=>commits.push(value)});
 await s.api.startSync();
 const remoteDoc={id:'journal_remote',metadata:{hasPendingWrites:false},data:()=>({schemaVersion:2,kind:'journal',id:'remote',version:crypto.randomUUID(),deleted:false,payload:JSON.stringify({...data,id:'remote'})})};
 const server={...snapshot(),docs:[remoteDoc],docChanges:()=>[{type:'added',doc:remoteDoc}]};
 s.watches[0].snapshot(server);for(let i=0;i<12&&!acknowledged;i++)await tick();
 assert.equal(received.length,1);assert.deepEqual(received[0].data,{...data,id:'remote'});
 assert.equal(commits.length,1);assert.deepEqual(JSON.parse(commits[0].payload),data);assert.equal(acknowledged,true);s.api.stopSync();
});

function serverDocument(kind,data,{version=crypto.randomUUID(),pending=false,deleted=false}={}) {
 const value={schemaVersion:2,kind,id:data.id,version,deleted,payload:JSON.stringify(data)};
 return {id:kind+'_'+data.id,metadata:{hasPendingWrites:pending},data:()=>value};
}
test("missing project options select a full listener without sharing a cursor", async () => {
  const {api,h,watches}=await harness();
  h.auth=async()=>({currentUser:{uid:"owner"},app:{}});
  const received=[];
  h.invoke=async(command,args)=>{
    if(command==="core_sync_receive")received.push(args.item);
    return command==="core_sync_quarantine"?{}:[];
  };
  try{
    await api.startSync();
    assert.equal(typeof watches[0].path,"string");
    const note=createNote("full snapshot");
    watches[0].snapshot({...snapshot(),docs:[serverDocument("note",note)]});
    for(let i=0;i<12&&!received.length;i++)await tick();
    assert.deepEqual(received.map(item=>item.id),[note.id]);
    assert.equal(api.useSyncState().ready,true);
  } finally {api.stopSync();}
});
test('a Firebase account switch blocks late records before the native session event', async () => {
  const s = await harness();
  const auth = {currentUser:{uid:'owner'},app:{options:{projectId:"archive-test"}}};
  s.h.auth = async () => auth;
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot(snapshot());
    await tick();
    auth.currentUser = {uid:'another-user'};
    const docs = [serverDocument('note',createNote('late old account record'))];
    watch.snapshot({...snapshot(),docs,docChanges:()=>[{type:'added',doc:docs[0]}]});
    await tick();
    assert.equal(s.h.session.epoch,'session-1');
    assert.equal(s.calls.includes('core_sync_receive'),false);
    assert.equal(watch.disposed,true);
    assert.equal(s.api.useSyncState().running,false);
  } finally {s.api.stopSync();}
});
test('reconnected production listener reads its full server baseline after cache-only additions',async()=>{
 const s=await harness(),received=[];
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_receive')received.push(args.item);
  return command==='core_sync_quarantine'?{}:[];
 };
 try {
  await s.api.startSync();const old=s.watches[0];old.snapshot(snapshot());
  for(let i=0;i<8;i++)await tick();
  old.error({code:'unavailable'});
  assert.equal(old.disposed,true);assert.equal(s.api.useSyncState().running,true);
  await new Promise(resolve=>setTimeout(resolve,2100));
  assert.equal(s.watches.length,2);
  const fresh=s.watches[1],doc=serverDocument('note',createNote('수신 복구'));
  fresh.snapshot({...snapshot(true),docs:[doc],docChanges:()=>[{type:'added',doc}]});
  fresh.snapshot({...snapshot(),docs:[doc],docChanges:()=>[]});
  for(let i=0;i<12;i++)await tick();
  assert.equal(received.length,1);assert.equal(received[0].id,doc.data().id);
  assert.equal(s.api.useSyncState().ready,true);
  old.snapshot({...snapshot(),docs:[serverDocument('note',createNote('오래된 연결'))]});
  for(let i=0;i<8;i++)await tick();
  assert.equal(received.length,1);
 } finally {s.api.stopSync();}
});
test('first confirmed server snapshot reads notes and journals even when metadata transition has no document changes',async()=>{
 const s=await harness(),received=[];
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_receive')received.push(args.item);
  return command==='core_sync_quarantine'?{}:[];
 };
 const note={...createNote(),title:'아이폰 메모',body:'보존할 본문',future:{preserve:[1,2]}},journal={id:'ios-journal',title:'작품',kind:'영화',rating:3,status:'completed',tags:[],favorite:false};
 const docs=[serverDocument('note',note),serverDocument('journal',journal)];
 await s.api.startSync();s.watches[0].snapshot({...snapshot(true),docs});await tick();assert.equal(received.length,0);
 s.watches[0].snapshot({...snapshot(),docs,docChanges:()=>[]});for(let i=0;i<8;i++)await tick();
 assert.equal(received.length,2);assert.deepEqual(received.find(v=>v.kind==='note').data,note);assert.deepEqual(received.find(v=>v.kind==='journal').data,journal);assert.equal(s.api.useSyncState().ready,true);s.api.stopSync();
});
test('an existing listener reapplies the confirmed baseline after skipped cache changes', async () => {
  const s = await harness(), received = [];
  s.h.invoke = async (command, args) => {
    if (command === 'core_sync_receive') received.push(args.item);
    return command === 'core_sync_quarantine' ? {} : [];
  };
  const note = createNote('memo');
  const journal = {id:'journal-1',title:'작품',kind:'영화',rating:3,status:'completed',tags:[],favorite:false};
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot({...snapshot(), docs:[serverDocument('note',note),serverDocument('journal',journal)]});
    await tick();
    assert.equal(s.api.useSyncState().ready,true);
    received.length = 0;

    const trashed = {...note, deleted:true};
    const docs = [
      serverDocument('note',trashed),
      serverDocument('journal',{id:journal.id},{deleted:true}),
    ];
    watch.snapshot({...snapshot(true),docs});
    await tick();
    assert.equal(s.api.useSyncState().ready,false);
    assert.deepEqual(received,[]);

    // Firestore can report only the metadata change after cache and server agree.
    watch.snapshot({...snapshot(),docs});
    await tick();
    assert.equal(s.watches.length,1);
    assert.equal(received.length,2);
    assert.deepEqual(received[0].data,trashed);
    assert.equal(received[0].deleted,false);
    assert.equal(received[1].deleted,true);
    assert.equal(s.api.useSyncState().ready,true);

    const restored = serverDocument('note',note);
    watch.snapshot({...snapshot(),docs:[restored,docs[1]],docChanges:()=>[{type:'modified',doc:restored}]});
    await tick();
    assert.equal(received.length,3);
    assert.deepEqual(received[2].data,note);
  } finally {s.api.stopSync();}
});
test('a cloud transaction waits for the outgoing envelope to be saved locally', async () => {
  const s = await harness(), saved = deferred(), saving = deferred();
  const data = createNote('before transaction');
  const item = {kind:'note',id:data.id,data,version:crypto.randomUUID(),baseVersion:'',revision:1,deleted:false};
  let writes = 0, acknowledged = false;
  s.h.invoke = async (command, args) => {
    if (command === 'core_sync_pending') return acknowledged ? [] : [item];
    if (command === 'core_sync_remember_write') {
      assert.deepEqual(args,{item,session:'session-1'});
      saving.resolve();
      await saved.promise;
    }
    if (command === 'core_sync_ack') acknowledged = true;
    return command === 'core_sync_quarantine' ? {} : [];
  };
  s.h.transaction = async (_, callback) => callback({get:async()=>({exists:()=>false}),set:()=>{writes++;}});
  try {
    await s.api.startSync();
    s.watches[0].snapshot(snapshot());
    await saving.promise;
    assert.equal(writes,0);
    assert.equal(acknowledged,false);
    saved.resolve();
    await tick();
    assert.equal(writes,1);
    assert.equal(acknowledged,true);
  } finally {s.api.stopSync();}
});
test('a failed local receive stops the upload pass and retry replays a full baseline', async () => {
  const s = await harness();
  const data = createNote('waiting');
  const pending = {kind:'note',id:data.id,data,version:crypto.randomUUID(),baseVersion:'',revision:1,deleted:false};
  const incoming = serverDocument('note',createNote('from iPhone'));
  let fail = true, stored = false, acknowledged = false, writes = 0;
  s.h.invoke = async (command, args) => {
    if (command === 'core_sync_receive') {
      if (fail) throw Error('simulated local disk failure');
      assert.equal(args.item.id,incoming.data().id);
      stored = true;
    }
    if (command === 'core_sync_pending') return acknowledged ? [] : [pending];
    if (command === 'core_sync_ack') acknowledged = true;
    return command === 'core_sync_quarantine' ? {} : [];
  };
  s.h.transaction = async (_, callback) => {
    assert.equal(stored,true);
    return callback({get:async()=>({exists:()=>false}),set:()=>{writes++;}});
  };
  try {
    await s.api.startSync();
    s.watches[0].snapshot({...snapshot(),docs:[incoming]});
    await tick();
    assert.equal(s.api.useSyncState().running,false);
    assert.match(s.api.useSyncState().error,/기기에 저장하지 못했습니다/);
    assert.equal(writes,0);
    assert.equal(acknowledged,false);

    fail = false;
    await s.api.retrySync();
    s.watches[1].snapshot({...snapshot(),docs:[incoming]});
    await tick();
    assert.equal(stored,true);
    assert.equal(writes,1);
    assert.equal(acknowledged,true);
    assert.equal(s.api.useSyncState().ready,true);
  } finally {s.api.stopSync();}
});
test('initial mixed snapshot persists confirmed remote documents without treating a local pending write as server data',async()=>{
 const s=await harness(),received=[];let acks=0;
 s.h.invoke=async(command,args)=>{if(command==='core_sync_receive')received.push(args.item);if(command==='core_sync_ack')acks++;return command==='core_sync_quarantine'?{}:[];};
 const confirmed=serverDocument('note',createNote('confirmed')),pending=serverDocument('note',createNote('pending'),{pending:true});
 await s.api.startSync();s.watches[0].snapshot({...snapshot(),docs:[confirmed,pending],metadata:{fromCache:false,hasPendingWrites:true}});for(let i=0;i<8;i++)await tick();
 assert.equal(received.length,1);assert.equal(received[0].id,confirmed.data().id);assert.equal(acks,0);assert.equal(s.api.useSyncState().ready,false);
 const committed={...pending,metadata:{hasPendingWrites:false}};s.watches[0].snapshot({...snapshot(),docs:[confirmed,committed]});for(let i=0;i<8;i++)await tick();
 assert.ok(received.some(v=>v.id===pending.data().id));assert.equal(s.api.useSyncState().ready,true);s.api.stopSync();
});
test('repeated metadata-only snapshots do not rewrite quarantine, poll pending data or republish ready state',async()=>{
 const s=await harness();let writes=0,reads=0;
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_quarantine'){if(args?.entries)writes++;return {};}
  if(command==='core_sync_pending')reads++;
  return [];
 };
 await s.api.startSync();s.watches[0].snapshot(snapshot());for(let i=0;i<8;i++)await tick();const before={writes,reads,state:s.api.useSyncState()};
 for(let i=0;i<100;i++)s.watches[0].snapshot(snapshot());for(let i=0;i<8;i++)await tick();
 assert.equal(writes,before.writes);assert.equal(reads,before.reads);assert.equal(s.api.useSyncState(),before.state);s.api.stopSync();
});
test('full initial baseline quarantines an invalid neighbour and still applies a valid iPhone note',async()=>{
 const s=await harness(),received=[];let quarantined={};
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_receive')received.push(args.item);
  if(command==='core_sync_quarantine'){if(args?.entries)quarantined=args.entries;return {};}
  return [];
 };
 const good=serverDocument('note',createNote('valid')),bad=serverDocument('note',{id:'bad',title:'incomplete'});
 await s.api.startSync();s.watches[0].snapshot({...snapshot(),docs:[good,bad]});for(let i=0;i<8;i++)await tick();
 assert.equal(received.length,1);assert.equal(received[0].id,good.data().id);assert.ok(quarantined[bad.id]);assert.equal(s.api.useSyncState().ready,true);s.api.stopSync();
});
test("a new malformed record updates quarantine status without a readiness change", async () => {
  const s = await harness();
  const bad = serverDocument("note", { id: "bad", title: "incomplete" });
  s.h.invoke = async (command) => command === "core_sync_quarantine" ? {} : [];
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot(snapshot());
    await tick();
    assert.equal(s.api.useSyncState().ready, true);
    watch.snapshot({ ...snapshot(), docs: [bad], docChanges: () => [{ type: "added", doc: bad }] });
    await tick();
    assert.equal(s.api.useSyncState().ready, true);
    assert.match(s.api.useSyncState().error, /수신 보류 1개/);
  } finally { s.api.stopSync(); }
});

test("quarantine releases a pending local original after confirmed absence and durable cleanup", async () => {
  const s = await harness(), cleared = deferred(), saving = deferred();
  const original = createNote("original"), other = createNote("another note");
  const bad = serverDocument("note", { id: original.id, title: "incomplete" });
  let pending = [original, other].map(data => ({
    kind: "note", id: data.id, data, revision: 1, version: crypto.randomUUID(), baseVersion: "", deleted: false,
  }));
  const writes = [], received = [];
  s.h.invoke = async (command, args) => {
    if (command === "core_sync_pending") return pending;
    if (command === "core_sync_receive") received.push(args.item);
    if (command === "core_sync_ack") pending = pending.filter(item => item.id !== args.item.id);
    if (command === "core_sync_quarantine") {
      if (args?.entries && !Object.keys(args.entries).length) { saving.resolve(); await cleared.promise; }
      return { [bad.id]: bad.data() };
    }
    return [];
  };
  s.h.transaction = async (_, callback) => callback({
    get: async () => ({ exists: () => false }),
    set: (_, envelope) => writes.push(envelope.id),
  });
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot({ ...snapshot(), docs: [bad] });
    for (let i = 0; i < 10 && !writes.length; i++) await tick();
    assert.deepEqual(writes, [other.id]);
    watch.snapshot({ ...snapshot(), metadata: { fromCache: false, hasPendingWrites: true },
      docChanges: () => [{ type: "removed", doc: bad }] });
    await tick();
    assert.match(s.api.useSyncState().error, /수신 보류 1개/);
    assert.deepEqual(writes, [other.id]);

    watch.snapshot(snapshot());
    await saving.promise;
    assert.match(s.api.useSyncState().error, /수신 보류 1개/);
    assert.deepEqual(writes, [other.id]);
    cleared.resolve();
    for (let i = 0; i < 10 && pending.length; i++) await tick();
    assert.deepEqual(writes, [other.id, original.id]);
    assert.equal(pending.length, 0);
    assert.deepEqual(received, []);
    assert.equal(s.api.useSyncState().error, "");
  } finally { cleared.resolve(); s.api.stopSync(); }
});

test("a transaction conflict is recorded even while the listener has not delivered it", async () => {
  const s = await harness(), data = createNote("local"), received = [];
  const item = {kind:"note",id:data.id,data,revision:1,version:crypto.randomUUID(),baseVersion:"",deleted:false};
  const remote = serverDocument("note",{...data,title:"other device"});
  let acks = 0, writes = 0;
  s.h.invoke = async (command,args) => {
    if (command === "core_sync_pending") return received.length ? [] : [item];
    if (command === "core_sync_receive") received.push(args.item);
    if (command === "core_sync_conflicts") return received;
    if (command === "core_sync_ack") acks++;
    return command === "core_sync_quarantine" ? {} : [];
  };
  s.h.transaction = async (_, callback) => callback({get:async()=>({...remote,exists:()=>true}),set:()=>{writes++;}});
  try {
    await s.api.startSync();
    s.watches[0].snapshot(snapshot());
    await tick();
    assert.equal(received.length,1);
    assert.equal(received[0].data.title,"other device");
    assert.equal(s.api.useSyncState().conflicts,1);
    assert.equal(acks,0);
    assert.equal(writes,0);
  } finally {s.api.stopSync();}
});
test("a later confirmed listener event wins over the transaction conflict", async () => {
  const s = await harness(), data = createNote("local"), received = [];
  const item = {kind:"note",id:data.id,data,revision:1,version:crypto.randomUUID(),baseVersion:"",deleted:false};
  const earlier = serverDocument("note",{...data,title:"older transaction read"});
  const latest = serverDocument("note",{...data,title:"newest listener event"});
  const read = deferred(), release = deferred();
  s.h.invoke = async (command,args) => {
    if (command === "core_sync_pending") return received.length ? [] : [item];
    if (command === "core_sync_receive") received.push(args.item);
    return command === "core_sync_quarantine" ? {} : [];
  };
  s.h.transaction = async (_,callback) => {
    const result = await callback({get:async()=>({...earlier,exists:()=>true}),set(){assert.fail("must not overwrite");}});
    read.resolve();
    await release.promise;
    return result;
  };
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot(snapshot());
    await read.promise;
    watch.snapshot({...snapshot(),docs:[latest],docChanges:()=>[{type:"modified",doc:latest}]});
    release.resolve();
    await tick();
    assert.deepEqual(received.map(value=>value.data.title),["newest listener event"]);
  } finally {release.resolve();s.api.stopSync();}
});
test("a stale same-version mismatch cannot leave an upload error after a confirmed repair", async () => {
  const s = await harness(), data = createNote("correct payload");
  const item = {kind:"note",id:data.id,data,revision:1,version:crypto.randomUUID(),baseVersion:"",deleted:false};
  const mismatched = serverDocument("note", { ...data, title: "older wrong payload" }, { version: item.version });
  const repaired = serverDocument("note", data, { version: item.version });
  const read = deferred(), release = deferred();
  const received = [];
  let pending = true;
  s.h.invoke = async (command, args) => {
    if (command === "core_sync_pending") return pending ? [item] : [];
    if (command === "core_sync_receive") { received.push(args.item); pending = false; }
    return command === "core_sync_quarantine" ? {} : [];
  };
  s.h.transaction = async (_, callback) => {
    const result = await callback({
      get: async () => ({ ...mismatched, exists: () => true }),
      set() { assert.fail("same-version read must not overwrite"); },
    });
    read.resolve();
    await release.promise;
    return result;
  };
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot(snapshot());
    await read.promise;
    watch.snapshot({ ...snapshot(), docs: [repaired], docChanges: () => [{ type: "modified", doc: repaired }] });
    release.resolve();
    await s.api.awaitCloudSends();
    for (let i = 0; i < 6; i++) await tick();
    assert.deepEqual(received.map(record => record.data.title), [data.title]);
    assert.equal(s.api.useSyncState().pending, 0);
    assert.equal(s.api.useSyncState().error, "");
  } finally { release.resolve(); s.api.stopSync(); }
});

test("a transaction conflict from a disposed listener generation waits for the new baseline", async () => {
  const s = await harness(), data = createNote("local"), received = [];
  const item = {kind:"note",id:data.id,data,revision:1,version:crypto.randomUUID(),baseVersion:"",deleted:false};
  const earlier = serverDocument("note",{...data,title:"old connection"});
  const read = deferred(), release = deferred();
  let acks = 0;
  s.h.invoke = async (command,args) => {
    if (command === "core_sync_pending") return [item];
    if (command === "core_sync_receive") received.push(args.item);
    if (command === "core_sync_ack") acks++;
    return command === "core_sync_quarantine" ? {} : [];
  };
  s.h.transaction = async (_,callback) => {
    const result = await callback({get:async()=>({...earlier,exists:()=>true}),set(){assert.fail("must not overwrite");}});
    read.resolve();
    await release.promise;
    return result;
  };
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot(snapshot());
    await read.promise;
    watch.error({code:"unavailable"});
    release.resolve();
    await s.api.awaitCloudSends();
    await tick();
    assert.equal(watch.disposed,true);
    assert.equal(s.api.useSyncState().ready,false);
    assert.equal(s.api.useSyncState().pending,1);
    assert.deepEqual(received,[]);
    assert.equal(acks,0);
  } finally {release.resolve();s.api.stopSync();}
});
test("a Firestore read crossing a cache transition cannot write against the old baseline", async () => {
  const s = await harness(), data = createNote("local");
  const item = {kind:"note",id:data.id,data,revision:1,version:crypto.randomUUID(),baseVersion:"",deleted:false};
  const reading = deferred(), release = deferred();
  let attempts = 0, writes = 0, acks = 0;
  s.h.invoke = async command => {
    if (command === "core_sync_pending") return acks ? [] : [item];
    if (command === "core_sync_ack") acks++;
    return command === "core_sync_quarantine" ? {} : [];
  };
  s.h.transaction = async (_, callback) => {
    attempts++;
    return callback({
      async get() {
        if (attempts === 1) { reading.resolve(); await release.promise; }
        return { exists: () => false };
      },
      set() { writes++; },
    });
  };
  try {
    await s.api.startSync();
    const watch = s.watches[0];
    watch.snapshot(snapshot());
    await reading.promise;
    watch.snapshot(snapshot(true));
    watch.snapshot(snapshot());
    await tick();
    release.resolve();
    for (let i = 0; i < 12 && !acks; i++) await tick();
    assert.equal(attempts, 2);
    assert.equal(writes, 1);
    assert.equal(acks, 1);
  } finally { release.resolve(); s.api.stopSync(); }
});

test('same server version with a different payload cannot be accepted as a successful send',async()=>{
 const s=await harness(),data={...createNote(),body:'보존할 원본'},item={kind:'note',id:data.id,data,version:crypto.randomUUID(),baseVersion:'',revision:1,deleted:false};let acks=0;
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_pending')return [item];if(command==='core_sync_ack')acks++;
  return command==='core_sync_quarantine'?{}:[];
 };
 s.h.transaction=async(_,callback)=>callback({get:async()=>({exists:()=>true,data:()=>({schemaVersion:2,kind:'note',id:data.id,version:item.version,deleted:false,payload:JSON.stringify({...data,body:'불일치'})})}),set(){throw Error('must not overwrite');}});
 await s.api.startSync();s.watches[0].snapshot(snapshot());for(let i=0;i<12;i++)await tick();
 assert.equal(acks,0);assert.equal(s.api.useSyncState().pending,1);assert.match(s.api.useSyncState().error,/확인 응답/);assert.equal(data.body,'보존할 원본');s.api.stopSync();
});
test('journal create, remote edit, PC edit and remote tombstone traverse the production adapter with full payloads',async(t)=>{
 const s=await harness();let pending=[],remote=null,received=[],acks=0;
 s.h.invoke=async(command,args)=>{
  if(command==='core_sync_pending')return pending;
  if(command==='core_sync_receive')received.push(args.item);
  if(command==='core_sync_ack'){pending=pending.filter(row=>row.version!==args.item.version);acks++;}
  return command==='core_sync_quarantine'?{}:[];
 };
 s.h.transaction=async(_,callback)=>callback({get:async()=>({exists:()=>remote!==null,data:()=>remote}),set:(_,value)=>{remote=structuredClone(value);}});
 const initial={id:'cross-journal',title:'양방향 검사',kind:'애니메이션',rating:4,status:'active',episodes:'12',sp:'별도 SP',memo:'첫 감상',tags:['원본'],favorite:false,sourceNumber:42,future:{keep:['a','b']}};
 const version=()=>crypto.randomUUID().toUpperCase();
 const row=(data,baseVersion)=>({kind:'journal',id:initial.id,data,version:version(),baseVersion,revision:acks+1,deleted:false});
 pending=[row(initial,'')];await s.api.startSync();s.watches[0].snapshot(snapshot());for(let i=0;i<12&&pending.length;i++)await tick();
 assert.equal(acks,1);assert.deepEqual(JSON.parse(remote.payload),initial);
 const iosData={...initial,memo:'아이폰에서 수정',rating:5};
 const ios=serverDocument('journal',iosData,{version:version()});remote=ios.data();s.watches[0].snapshot({...snapshot(),docs:[ios],docChanges:()=>[{type:'modified',doc:ios}]});for(let i=0;i<8;i++)await tick();
 assert.deepEqual(received.at(-1).data,iosData);
 const pcData={...iosData,memo:'PC에서 다시 수정',status:'completed',completedDate:'2026-11-06'};
 pending=[row(pcData,remote.version)];
 t.mock.timers.enable({apis:['setTimeout']});
 s.events.find(event=>event.name==='core:changed').callback({payload:'journal'});
 t.mock.timers.tick(3000);t.mock.timers.reset();
 for(let i=0;i<12&&pending.length;i++)await tick();
 assert.equal(acks,2);assert.deepEqual(JSON.parse(remote.payload),pcData);assert.deepEqual(pcData.future,{keep:['a','b']});
 const tombstone=serverDocument('journal',{id:initial.id},{version:version(),deleted:true});remote=tombstone.data();s.watches[0].snapshot({...snapshot(),docs:[tombstone],docChanges:()=>[{type:'modified',doc:tombstone}]});for(let i=0;i<8;i++)await tick();
 assert.equal(received.at(-1).deleted,true);assert.deepEqual(received.at(-1).data,{id:initial.id});assert.equal(pending.length,0);s.api.stopSync();
});

test("one sync session covers attachment ordering, offline edits, reconnect conflict, copy, and deletion", async (t) => {
  const { h, api, watches, events } = await harness();
  const cloud = new Map(), pending = new Map(), received = new Map(), conflicts = new Map();
  const attachment = new Blob(["integration attachment"]);
  const fileID = crypto.randomUUID();
  const file = {
    id: fileID, fileName: fileID + ".txt", name: "fixture.txt", mime: "text/plain",
    size: attachment.size, sha256: await blobSha256(attachment), owner: "account:owner",
    createdAt: new Date().toISOString(),
  };
  const note = { ...createNote("첨부 메모"), attachments: [file] };
  const journal = {
    id: "integration-journal", title: "감상기록", kind: "영화", rating: 4,
    memo: "공통 원본", future: { preserved: ["future field"] },
  };
  const key = (kind, id) => kind + "_" + id;
  const doc = (id, value) => ({ id, metadata: { hasPendingWrites: false }, data: () => value });
  const notify = (changes = [], fromCache = false) => watches.at(-1).snapshot({
    ...snapshot(fromCache), docs: [...cloud].map(([id, value]) => doc(id, value)),
    docChanges: () => changes.map(id => ({ type: "modified", doc: doc(id, cloud.get(id)) })),
  });
  const serverWrite = (kind, data, deleted = false) => {
    const record = serverDocument(kind, data, { deleted });
    cloud.set(record.id, record.data());
    return record.data();
  };
  const changed = () => events.find(event => event.name === "core:changed" && !event.disposed).callback();
  const until = async (condition, label) => {
    const deadline = performance.now() + 2_000;
    while (!condition() && performance.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(condition(), `${label}: ${api.useSyncState().error}`);
  };
  let revision = 0, attachmentStored = false, offline = false;
  const put = (kind, data, baseVersion, deleted = false) => {
    const row = { kind, id: data.id, data, baseVersion, revision: ++revision, version: crypto.randomUUID(), deleted };
    pending.set(key(kind, data.id), row);
    return row;
  };
  h.readFile = async () => attachment;
  h.fileMetadata = async () => {
    if (!attachmentStored) throw Object.assign(new Error("missing"), { code: "storage/object-not-found" });
    return { size: file.size, customMetadata: { fileName: file.fileName, owner: "owner", sha256: file.sha256 } };
  };
  h.fileUpload = () => ({
    cancel() { return false; },
    on(_event, progress, _error, complete) {
      attachmentStored = true;
      progress({ bytesTransferred: file.size });
      complete();
    },
  });
  h.invoke = async (command, { item } = {}) => {
    if (command === "core_sync_quarantine") return {};
    if (command === "core_sync_pending")
      return [...pending].filter(([id]) => !conflicts.has(id)).map(([, value]) => value);
    if (command === "core_sync_conflicts") return [...conflicts.values()];
    if (command === "core_sync_ack") pending.delete(key(item.kind, item.id));
    if (command === "core_sync_receive") {
      const id = key(item.kind, item.id), local = pending.get(id);
      if (local && local.baseVersion !== item.version && local.version !== item.version) {
        conflicts.set(id, { ...item, local: { data: local.data, revision: local.revision, version: local.version, deleted: false } });
      } else received.set(id, item);
    }
    return [];
  };
  h.conflicts = async () => [...conflicts.values()];
  h.list = async () => [];
  h.putJournalConflictCopy = async (data) => { put("journal", data, ""); changed(); return true; };
  h.resolve = async (kind, id, useRemote, expectedRemote, expectedLocal) => {
    const recordID = key(kind, id), conflict = conflicts.get(recordID);
    assert.equal(useRemote, true);
    assert.deepEqual(expectedLocal, conflict.local);
    assert.deepEqual(expectedRemote, { version: conflict.version, data: conflict.data, deleted: conflict.deleted });
    received.set(recordID, conflict);
    pending.delete(recordID);
    conflicts.delete(recordID);
  };
  h.transaction = async (_, callback) => {
    assert.equal(offline, false);
    return callback({
      async get(path) {
        const value = cloud.get(path.split("/").at(-1));
        return { exists: () => value !== undefined, data: () => value };
      },
      set(path, value) {
        const data = JSON.parse(value.payload);
        if (data.attachments?.length) assert.ok(attachmentStored, "attachment bytes must precede note metadata");
        cloud.set(path.split("/").at(-1), structuredClone(value));
      },
    });
  };

  try {
    put("note", note, "");
    put("journal", journal, "");
    await api.startSync();
    notify();
    await until(() => pending.size === 0, "initial note and journal acknowledged");
    assert.ok(attachmentStored);
    const noteKey = key("note", note.id);
    assert.deepEqual(JSON.parse(cloud.get(noteKey).payload).attachments, [file]);
    const phoneNote = { ...note, body: "iPhone 본문 편집" };
    serverWrite("note", phoneNote);
    notify([noteKey]);
    await until(() => received.get(noteKey)?.data.body === phoneNote.body, "phone edit reaches PC with attachment");
    assert.deepEqual(received.get(noteKey).data.attachments, [file]);
    const journalKey = key("journal", journal.id);
    const originalVersion = cloud.get(journalKey).version;

    offline = true;
    notify([], true);
    const localEdit = { ...journal, memo: "PC 오프라인 편집" };
    const local = put("journal", localEdit, originalVersion);
    changed();
    const phoneEdit = { ...journal, memo: "iPhone 편집", rating: 5 };
    const phone = serverWrite("journal", phoneEdit);
    await tick();
    assert.equal(pending.get(journalKey).version, local.version);
    assert.equal(api.useSyncState().ready, false);

    api.stopSync();
    await api.startSync();
    notify([], true);
    await tick();
    assert.equal(pending.get(journalKey).version, local.version);
    offline = false;
    notify();
    await until(() => conflicts.has(journalKey), "reconnected devices compare competing edits");
    assert.equal(cloud.get(journalKey).version, phone.version);
    const [review] = await api.syncConflicts();
    assert.deepEqual(review.local.data, localEdit);
    assert.deepEqual(review.data, phoneEdit);
    assert.equal(await api.copyJournalConflict(review), true);
    const copyID = "journal-copy-" + local.version.toLowerCase();
    const copyKey = key("journal", copyID);
    await until(() => cloud.has(copyKey) && !pending.has(copyKey), "local conflict version becomes a separate record");
    await api.resolveSync(review.kind, review.id, true,
      { version: review.version, deleted: review.deleted, data: review.data }, review.local, review.reviewSession);
    assert.equal(received.get(journalKey).data.memo, phoneEdit.memo);
    assert.equal(JSON.parse(cloud.get(copyKey).payload).memo, localEdit.memo);
    assert.deepEqual(JSON.parse(cloud.get(copyKey).payload).future, journal.future);

    const trashed = serverWrite("journal", { ...phoneEdit, deleted: true });
    notify([journalKey]);
    await until(() => received.get(journalKey)?.data.deleted, "phone trash state reaches PC");
    assert.equal(received.get(journalKey).data.memo, phoneEdit.memo);
    put("journal", phoneEdit, trashed.version, true);
    t.mock.timers.enable({apis:["setTimeout"]});
    changed();
    t.mock.timers.tick(3000);
    t.mock.timers.reset();
    await until(() => cloud.get(journalKey).deleted && !pending.has(journalKey), "PC purge reaches server");
    assert.deepEqual(JSON.parse(cloud.get(journalKey).payload), { id: journal.id });
    assert.ok(cloud.has(copyKey), "deleting the original does not remove its conflict copy");
    assert.equal(pending.size, 0);
    assert.equal(conflicts.size, 0);
  } finally {
    api.stopSync();
    await api.awaitCloudSends();
  }
});

test('transient attachment outage preserves file IDs and lets verified note text commit',async()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const saved=new Map();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
   getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v)
 }});
 let s;
 try {
   s=await fileHarness(true);
   s.upload.resolve();
   await s.api.awaitCloudSends();
   for(let i=0;i<30&&!s.inspect().acknowledged;i++)await tick();
   assert.equal(s.inspect().transactions,1);
   assert.equal(s.inspect().acknowledged,true);
   const queue=JSON.parse(saved.get('archive.pendingFiles.1.owner'));
   assert.equal(queue.length,1);
   assert.equal(queue[0][2].length,1);
   assert.ok(!JSON.stringify(queue).includes('durable attachment'));
 } finally {
   s?.api.stopSync();
   if(original)Object.defineProperty(globalThis,'localStorage',original);
   else delete globalThis.localStorage;
 }
});

test("resume uses inclusive server timestamps only for the same durable local revision and project",async()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
 const c={at:Date.now(),revision:9,seconds:Math.floor(Date.now()/1000)-60,nanoseconds:123000};
 let key="archive.cursor.2.archive-test.owner";
 Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
   getItem:k=>k===key?JSON.stringify(c):null,setItem:()=>{}
 }});
 const {api,h,watches}=await harness();
 h.invoke=async name=>name==="core_status"?{revision:9}:name==="core_sync_quarantine"?{}:[];
 try{
   await api.startSync();
   assert.equal(watches[0].path.condition.field,"updatedAt");
   assert.equal(watches[0].path.condition.op,">=");
   assert.equal(watches[0].path.condition.value.nanoseconds,123000);
   c.revision=8;
   await api.startSync();
   assert.equal(typeof watches.at(-1).path,"string");
   c.revision=9;c.at=Date.now()-86401000;
   await api.startSync();
   assert.equal(typeof watches.at(-1).path,"string");
   c.at=Date.now();key="archive.cursor.2.archive-test.someoneElse";
   await api.startSync();
   assert.equal(typeof watches.at(-1).path,"string");
 }finally{
  api.stopSync();
  if(old)Object.defineProperty(globalThis,"localStorage",old);
  else delete globalThis.localStorage;
 }
});

test("unavailable queue storage never acknowledges a note with a stranded file",async()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
 Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
   getItem:()=>null,setItem:()=>{throw Error("storage full")}
 }});
 let s;
 try{
   s=await fileHarness(true);s.upload.resolve();
   await s.api.awaitCloudSends();
   await tick();
   assert.equal(s.inspect().transactions,0);
   assert.equal(s.inspect().acknowledged,false);
 }finally{
   s?.api.stopSync();
   if(old)Object.defineProperty(globalThis,"localStorage",old);
   else delete globalThis.localStorage;
 }
});
test("continuous edits wake the queue at 15s without waiting for idle",async t=>{
 const s=await harness();
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,"performance");
 let now=0;
 try{
   await s.api.startSync();s.watches[0].snapshot(snapshot());
   for(let i=0;i<12;i++)await tick();
   const change=s.events.find(e=>e.name==="core:changed").callback;
   const count=()=>s.calls.filter(c=>c==="core_sync_pending").length;
   const before=count();
   Object.defineProperty(globalThis,"performance",{configurable:true,value:{now:()=>now}});
   t.mock.timers.enable({apis:["setTimeout"]});
   for(now=0;now<15000;now+=1000){
     change({payload:"note"});
     if(now<14000)t.mock.timers.tick(1000);
   }
   await tick();assert.equal(count(),before);
   t.mock.timers.tick(1000);
   for(let i=0;i<6;i++)await tick();
   assert.ok(count()>before);
 }finally{
   t.mock.timers.reset();
   if(descriptor)Object.defineProperty(globalThis,"performance",descriptor);
   else delete globalThis.performance;
   s.api.stopSync();
 }
});
