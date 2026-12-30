import test from "node:test";
import assert from "node:assert/strict";
import { SyncEngine } from "../src/core/sync-engine.ts";
import {
  encodeCloud,
  decodeCloud,
  decodeCloudChanges,
  localOnlyDesktopDocument,
  desktopCloudPath,
  validPersonal,
} from "../src/core/desktop-cloud.ts";
import { createNote } from "../src/lib/model.ts";
import { SyncRun } from "../src/core/sync-run.ts";
import { retryableSyncError } from "../src/core/sync-errors.ts";
test("private note folders and settings roundtrip through sync and reject malformed filters", () => {
  for (const [kind, data] of [
    ["note_folder", {id:"folder-1",title:"업무",type:"smart",tags:["업무"],match:"all"}],
    ["note_settings", {id:"notes-preferences",sort:"title",layout:"gallery",descending:false}],
  ]) {
    const value = {...item(),kind,id:data.id,data};
    assert.deepEqual(decodeCloud(`${kind}_${data.id}`,encodeCloud(value)).data,data);
    const malformed = {...value,data:{...data,...(kind === "note_folder" ? {tags:[{}]} : {descending:"false"})}};
    assert.throws(()=>encodeCloud(malformed));
  }
});
function item() {
  const data = createNote("new");
  return {
    kind: "note",
    id: data.id,
    data,
    revision: 1,
    version: crypto.randomUUID(),
    baseVersion: "",
    deleted: false,
  };
}
function setup(send, clock) {
  let doc, ready, error;
  const writes = [],
    acks = [],
    received = [];
  let pending = [item()];
  let stopped = 0;
  const watches = [];
  const local = {
    pending: async () => structuredClone(pending),
    acknowledge: async (record) => {
      acks.push(record);
      pending = pending.filter((r) => r.kind !== record.kind || r.id !== record.id || r.version !== record.version);
    },
    receive: async (record) => received.push(record),
    conflicts: async () => [],
  };
  const remote = {
    watch: (d, r, e) => {
      watches.push({doc:d,ready:r,error:e});
      doc = d;
      ready = r;
      error = e;
      return () => stopped++;
    },
    send: async (record) => {
      writes.push(record);
      if (send) await send(record);
    },
  };
  const states = [];
  const engine = new SyncEngine(local, remote, (s) => states.push(s), clock);
  engine.start();
  return {
    engine,
    writes,
    acks,
    received,
    states,
    ready: (value) => ready(value),
    doc: (v) => doc(v),
    error: (e) => error(e),
    setPending: (v) => (pending = v),
    stopped: () => stopped,
    watches,
  };
}
test("a confirmed change from another device is applied before the remaining uploads", async () => {
  const first = item(), second = item(), third = item();
  const incoming = {...item(), kind:"journal"};
  let release, signal;
  const sending = new Promise(resolve => { signal = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const s = setup(async record => {
    if (record.id === first.id) {
      signal();
      await gate;
    } else {
      assert.deepEqual(s.received,[incoming]);
    }
  });
  s.setPending([first,second,third]);
  s.ready();
  await sending;
  s.doc(incoming);
  release();
  await s.engine.idle();
  assert.deepEqual(s.writes.map(record => record.id),[first.id,second.id,third.id]);
  assert.deepEqual(s.received,[incoming]);
  assert.equal(s.engine.state.pending,0);
  s.engine.stop();
});
test("an echo from this pass does not interrupt the upload queue", async () => {
  const first = item(), second = item();
  const s = setup(async record => {
    if (record.id === first.id) s.doc(record);
    if (record.id === second.id) assert.deepEqual(s.received,[]);
  });
  s.setPending([first,second]);
  s.ready();
  await s.engine.idle();
  assert.deepEqual(s.writes.map(record => record.id),[first.id,second.id]);
  assert.deepEqual(s.received,[first]);
  s.engine.stop();
});
test("cloud encoding roundtrips new records and rejects oversized/foreign kinds", () => {
  const record = item();
  assert.deepEqual(
    decodeCloud(`note_${record.id}`, encodeCloud(record)).data,
    record.data,
  );
  assert.throws(() => encodeCloud({ ...record, kind: "track" }));
  assert.throws(() =>
    encodeCloud({
      ...record,
      data: { ...record.data, body: "x".repeat(700001) },
    }),
  );
  assert.throws(() => desktopCloudPath("../another"));
});
test("sync waits for server initial state and acknowledges only committed writes", async () => {
  const s = setup();
  await s.engine.wake();
  assert.equal(s.writes.length, 0);
  s.ready();
  await s.engine.idle();
  assert.equal(s.writes.length, 1);
  assert.equal(s.acks.length, 1);
  s.engine.stop();
  assert.equal(s.stopped(), 1);
});
test("failed sends stay pending and can be retried without changing mutation id", async () => {
  let fail = true;
  const s = setup(() => {
    if (fail) throw new Error("offline");
  });
  s.ready();
  await s.engine.idle();
  assert.equal(s.acks.length, 0);
  const version = s.writes[0].version;
  fail = false;
  await s.engine.retry();
  assert.equal(s.acks[0].version, version);
  s.engine.stop();
});
test("a stop during send cannot acknowledge or apply a late event", async () => {
  let finish;
  const s = setup(() => new Promise((resolve) => (finish = resolve)));
  s.ready();
  await new Promise((resolve) => setImmediate(resolve));
  s.engine.stop();
  finish();
  await s.engine.idle();
  assert.equal(s.acks.length, 0);
  s.doc(item());
  await s.engine.idle();
  assert.equal(s.received.length, 0);
});
test("permanent deletion sends only an ID tombstone, without deleted content", () => {
  const original = item();
  const deleted = {
    ...original,
    deleted: true,
    data: { ...original.data, body: "private".repeat(200000) },
  };
  const encoded = encodeCloud(deleted);
  assert.deepEqual(JSON.parse(encoded.payload), { id: original.id });
  assert.equal(decodeCloud(`note_${original.id}`, encoded).deleted, true);
});

function fakeClock() {
  let now = 1000,
    next = 0;
  const tasks = new Map();
  return {
    now: () => now,
    schedule(callback, delay) {
      const id = ++next;
      tasks.set(id, { callback, delay });
      return () => tasks.delete(id);
    },
    delays: () => [...tasks.values()].map((v) => v.delay),
    fire() {
      const [id, task] = tasks.entries().next().value;
      tasks.delete(id);
      now += task.delay;
      task.callback();
    },
  };
}
test("transient sends automatically retry with capped backoff and the same mutation", async () => {
  const clock = fakeClock();
  let fail = true;
  const s = setup(() => {
    if (fail) throw { code: "firestore/unavailable" };
  }, clock);
  s.ready();
  await s.engine.idle();
  const version = s.writes[0].version;
  for (const delay of [2000, 4000, 8000, 16000, 32000, 60000, 60000]) {
    assert.deepEqual(clock.delays(), [delay]);
    assert.equal(s.engine.state.retryAt, clock.now() + delay);
    clock.fire();
    await s.engine.idle();
  }
  assert.equal(s.acks.length, 0);
  fail = false;
  clock.fire();
  await s.engine.idle();
  assert.ok(s.writes.every((v) => v.version === version));
  assert.equal(s.acks.length, 1);
  assert.equal(s.engine.state.error, "");
  assert.equal(s.engine.state.pending, 0);
  assert.equal(s.engine.state.retryAt, 0);
  assert.deepEqual(clock.delays(), []);
  s.engine.stop();
});
test("new notes send while a failed journal copy keeps its own retry deadline", async () => {
  const clock = fakeClock();
  const failed = { ...item(), kind: "journal" };
  const note = item();
  const s = setup(record => {
    if (record.version === failed.version) throw { code: "unavailable" };
  }, clock);
  s.setPending([failed]);
  s.ready();
  await s.engine.idle();
  const deadline = s.engine.state.retryAt;

  s.setPending([failed, note]);
  await s.engine.wake();
  await s.engine.idle();
  assert.deepEqual(s.writes.map(record => record.version), [failed.version, note.version]);
  assert.deepEqual(s.acks.map(record => record.version), [note.version]);
  assert.equal(s.engine.state.retryAt, deadline);
  assert.deepEqual(clock.delays(), [2000]);
  assert.ok(s.engine.state.error.includes(failed.id));

  clock.fire();
  await s.engine.idle();
  assert.equal(s.writes.at(-1).version, failed.version);
  assert.deepEqual(clock.delays(), [4000]);

  const newer = { ...failed, version: crypto.randomUUID() };
  s.setPending([newer]);
  await s.engine.wake();
  await s.engine.idle();
  assert.equal(s.acks.at(-1).version, newer.version);
  assert.equal(s.engine.state.error, "");
  assert.deepEqual(clock.delays(), []);
  s.engine.stop();
});

test("a permanent upload failure waits for explicit retry while unrelated writes continue", async () => {
  const clock = fakeClock();
  const bad = item(), good = item();
  let fail = true;
  const s = setup(record => {
    if (fail && record.version === bad.version) throw new Error("invalid payload");
  }, clock);
  s.setPending([bad]);
  s.ready();
  await s.engine.idle();
  s.setPending([bad, good]);
  await s.engine.wake();
  await s.engine.idle();
  assert.deepEqual(s.writes.map(record => record.version), [bad.version, good.version]);
  assert.equal(s.engine.state.pending, 1);
  assert.deepEqual(clock.delays(), []);

  fail = false;
  await s.engine.retry();
  await s.engine.idle();
  assert.equal(s.acks.at(-1).version, bad.version);
  assert.equal(s.engine.state.pending, 0);
  s.engine.stop();
});

test("permission, login, validation and conflict failures do not schedule retry loops", async () => {
  for (const error of [
    { code: "permission-denied" },
    { code: "unauthenticated" },
    new Error("conflict"),
    new Error("oversized"),
  ]) {
    const clock = fakeClock();
    const s = setup(() => {
      throw error;
    }, clock);
    s.ready();
    await s.engine.idle();
    assert.deepEqual(clock.delays(), []);
    assert.equal(s.acks.length, 0);
    assert.equal(s.engine.state.pending, 1);
    assert.ok(s.engine.state.error);
    s.engine.stop();
  }
  assert.equal(retryableSyncError({ code: "resource-exhausted" }), false);
});
test("cached state pauses sends and refreshes pending count; server recovery resumes", async () => {
  const s = setup();
  await s.engine.idle();
  assert.equal(s.engine.state.pending, 1);
  assert.equal(s.writes.length, 0);
  s.ready(false);
  const records = [item(), item()];
  s.setPending(records);
  await s.engine.wake();
  assert.equal(s.engine.state.pending, 2);
  assert.equal(s.engine.state.ready, false);
  assert.equal(s.writes.length, 0);
  s.ready(true);
  await s.engine.idle();
  assert.equal(s.acks.length, 2);
  assert.equal(s.engine.state.ready, true);
  s.engine.stop();
});
test("offline notification cancels retry until a fresh server snapshot", async () => {
  const clock = fakeClock();
  let fail = true;
  const s = setup(() => {
    if (fail) throw { code: "unavailable" };
  }, clock);
  s.ready();
  await s.engine.idle();
  assert.equal(clock.delays().length, 1);
  s.ready(false);
  assert.deepEqual(clock.delays(), []);
  assert.equal(s.engine.state.retryAt, 0);
  fail = false;
  s.ready();
  await s.engine.idle();
  assert.equal(s.acks.length, 1);
  s.engine.stop();
});
test("stop cancels scheduled retries and rejects all late callbacks", async () => {
  const clock = fakeClock();
  const s = setup(() => {
    throw { code: "unavailable" };
  }, clock);
  s.ready();
  await s.engine.idle();
  assert.equal(clock.delays().length, 1);
  s.engine.stop();
  const state = { ...s.engine.state },
    count = s.states.length;
  s.ready();
  s.error(new Error("late permission"));
  s.doc(item());
  await s.engine.wake();
  await s.engine.idle();
  assert.deepEqual(clock.delays(), []);
  assert.deepEqual(s.engine.state, state);
  assert.equal(s.states.length, count);
  assert.equal(s.writes.length, 1);
  s.engine.stop();
  assert.equal(s.stopped(), 1);
});
test("listener failure is shown and leaves durable pending data intact", async () => {
  const s = setup();
  await s.engine.idle();
  s.error({ code: "permission-denied" });
  assert.equal(s.engine.state.running, false);
  assert.match(s.engine.state.error, /권한/);
  assert.equal(s.engine.state.pending, 1);
  assert.equal(s.acks.length, 0);
  s.ready();
  await s.engine.idle();
  assert.equal(s.writes.length, 0);
});
test("transient receive failures reconnect, ignore old callbacks, and resume the same pending write", async () => {
  const clock = fakeClock();
  const s = setup(undefined, clock);
  await s.engine.idle();
  const first = s.watches[0];
  first.error({code:"unavailable"});
  assert.equal(s.engine.state.running,true);
  assert.equal(s.engine.state.ready,false);
  assert.equal(s.engine.state.pending,1);
  assert.deepEqual(clock.delays(),[2000]);
  // Repeated local notifications cannot defeat listener recovery backoff.
  for (let i=0;i<10;i++) await s.engine.wake();
  assert.deepEqual(clock.delays(),[2000]);
  first.ready();first.doc(item());first.error({code:"permission-denied"});
  await s.engine.idle();
  assert.equal(s.writes.length,0);
  assert.equal(s.received.length,0);
  clock.fire();
  assert.equal(s.watches.length,2);
  await s.engine.idle();
  assert.equal(s.writes.length,0,"wait for a fresh confirmed server baseline");
  s.watches[1].ready();await s.engine.idle();
  assert.equal(s.acks.length,1);
  assert.equal(s.engine.state.pending,0);
  assert.equal(s.engine.state.error,"");
  s.engine.stop();assert.equal(s.stopped(),2);
});
test("receive reconnect backoff is bounded and stopping cancels recovery", async () => {
  const clock=fakeClock();const s=setup(undefined,clock);
  for (const delay of [2000,4000,8000,16000,32000,60000,60000]) {
    s.error({code:"deadline-exceeded"});
    assert.deepEqual(clock.delays(),[delay]);clock.fire();
  }
  s.error({code:"unavailable"});
  const count=s.watches.length;
  s.engine.stop();assert.deepEqual(clock.delays(),[]);
  await s.engine.wake();assert.equal(s.watches.length,count);
});
test("manual retry reconnects a failed listener before its timer and waits for the new baseline", async () => {
  const clock = fakeClock();
  const s = setup(undefined, clock);
  const previous = s.watches[0];
  previous.error({ code: "unavailable" });
  assert.deepEqual(clock.delays(), [2000]);
  await Promise.all([s.engine.retry(), s.engine.retry()]);
  assert.equal(s.watches.length, 2);
  assert.deepEqual(clock.delays(), []);

  previous.ready();
  previous.doc(item());
  await s.engine.idle();
  assert.equal(s.received.length, 0);
  assert.equal(s.writes.length, 0);
  s.watches[1].ready();
  await s.engine.idle();
  assert.equal(s.writes.length, 1);
  assert.equal(s.acks.length, 1);
  s.engine.stop();
});

test("manual retry cancels backoff without creating concurrent sends", async () => {
  const clock = fakeClock();
  let fail = true;
  const s = setup(() => {
    if (fail) throw { code: "deadline-exceeded" };
  }, clock);
  s.ready();
  await s.engine.idle();
  fail = false;
  await Promise.all([s.engine.retry(), s.engine.retry(), s.engine.retry()]);
  await s.engine.idle();
  assert.equal(s.acks.length, 1);
  assert.deepEqual(clock.delays(), []);
  assert.equal(s.writes.length, 2);
  s.engine.stop();
});
test("stopped async setup disposes listeners that arrive later exactly once", async () => {
  const owner = new SyncRun();
  const calls = [];
  owner.own(() => calls.push("engine"));
  let finish;
  const registering = new Promise((resolve) => {
    finish = resolve;
  }).then((unsubscribe) => owner.own(unsubscribe));
  owner.stop();
  finish(() => calls.push("late listener"));
  await registering;
  owner.stop();
  assert.deepEqual(calls, ["engine", "late listener"]);
  assert.equal(owner.active, false);
});
test("replaced setup cleanup cannot dispose a newer run", () => {
  const old = new SyncRun(),
    next = new SyncRun(),
    calls = [];
  old.stop();
  next.own(() => calls.push("new listener"));
  old.own(() => calls.push("old listener"));
  assert.equal(next.active, true);
  assert.deepEqual(calls, ["old listener"]);
  next.stop();
  assert.deepEqual(calls, ["old listener", "new listener"]);
});

test("a remote version on another record cannot acknowledge an unsent local record", async () => {
  const s = setup(() => {
    throw new Error("failed write");
  });
  s.ready();
  await s.engine.idle();
  const other = item();
  other.version = s.writes[0].version;
  s.doc(other);
  await s.engine.idle();
  assert.equal(s.acks.length, 0);
  assert.equal(s.engine.state.pending, 1);
  assert.equal(s.received.length, 1);
  s.engine.stop();
});

test("Tiptap null defaults survive cloud roundtrip without normalization", () => {
  const record = item();
  const text = {type:"paragraph",attrs:{textAlign:null},content:[{type:"text",text:"기본 메모"}]};
  record.data.bodyDocument = {type:"doc",content:[
    text,
    {type:"heading",attrs:{level:2,textAlign:null,id:null,collapsed:null},content:[{type:"text",text:"제목"}]},
    {type:"orderedList",attrs:{start:null,type:null},content:[{type:"listItem",content:[text]}]},
    {type:"table",content:[{type:"tableRow",content:[{type:"tableCell",attrs:{rowspan:null,colspan:null,colwidth:null,align:null},content:[text]}]}]},
    {type:"paragraph",content:[{type:"noteReference",attrs:{noteId:"target",label:"연결",headingId:null,autoTitle:null}}]},
  ]};
  const original = structuredClone(record);
  const envelope = encodeCloud(record);
  assert.deepEqual(decodeCloud(`note_${record.id}`,envelope).data,record.data);
  assert.deepEqual(record,original);
  assert.equal(JSON.parse(envelope.payload).bodyDocument.content[0].attrs.textAlign,null);
});

test("optional rich null defaults do not admit malformed values", () => {
  for (const attrs of [{textAlign:"diagonal"},{textAlign:false},{textAlign:0}]) {
    const record = item();
    record.data.bodyDocument = {type:"doc",content:[{type:"paragraph",attrs,content:[]}]};
    const before = structuredClone(record);
    assert.throws(()=>encodeCloud(record));
    assert.deepEqual(record,before);
  }
});

test("unrecognized settings stay local while note display preferences still sync", () => {
  const data={id:"obsolete-preferences",recordType:"obsolete_settings",widgets:["music"],future:{preserved:true}};
  assert.equal(validPersonal("note_settings",data),false);
  assert.throws(()=>encodeCloud({...item(),kind:"note_settings",id:data.id,data}),/지원하지 않는 메모 보기 설정/);
  const rejected=new Map([["note_settings_obsolete-preferences",{old:true}]]);
  assert.deepEqual(decodeCloudChanges([{id:"note_settings_obsolete-preferences",value:{payload:JSON.stringify(data)}}],rejected),[]);
  assert.equal(rejected.size,0);
  const prefs={id:"notes-preferences",sort:"title",layout:"gallery",descending:false};
  assert.deepEqual(decodeCloud("note_settings_notes-preferences",encodeCloud({...item(),kind:"note_settings",id:prefs.id,data:prefs})).data,prefs);
});

test("legacy local records stay out of live sync without blocking notes", () => {
  const keys = ["bookmark_saved", "note_settings_obsolete-preferences"];
  const rejected = new Map(keys.map((key) => [key, { old: true }]));
  const note = item();
  const changes = keys.map((id) => ({ id, value: null }));
  changes.push({ id: `note_${note.id}`, value: encodeCloud(note) });
  assert.deepEqual(keys.map(localOnlyDesktopDocument), [true, true]);
  for (const key of ["event_schedule","note_a", "note_folder_a", "note_settings_notes-preferences", "journal_a"])
    assert.equal(localOnlyDesktopDocument(key), false);
  assert.deepEqual(decodeCloudChanges(changes, rejected).map(({ id }) => id), [note.id]);
  assert.equal(rejected.size, 0);
});

test("invalid neighbour cannot poison a server batch",()=>{
 const a=item(),b=item(),bad={schemaVersion:999,future:{keep:true}},rejected=new Map();
 assert.equal(decodeCloudChanges([{id:`note_${a.id}`,value:encodeCloud(a)},{id:`note_${b.id}`,value:bad}],rejected).length,1);
 assert.deepEqual(rejected.get(`note_${b.id}`),bad);
 assert.equal(decodeCloudChanges([{id:`note_${b.id}`,value:encodeCloud(b)}],rejected).length,1);
 assert.equal(rejected.size,0);
 decodeCloudChanges([{id:"bad",value:null}],rejected);
 decodeCloudChanges([{id:"bad",value:null,removed:true}],rejected);
 assert.equal(rejected.size,0);
});

test("wire rejects oversized original JSON and malformed version tokens before normalization",()=>{
 const record=item(), envelope=encodeCloud(record), key=`note_${record.id}`;
 assert.throws(()=>decodeCloud(key,{...envelope,payload:" ".repeat(700001)+envelope.payload}));
 assert.throws(()=>decodeCloud(key,{...envelope,version:"-".repeat(36)}));
 assert.deepEqual(decodeCloud(key,envelope).data,record.data);
});

test("calendar sync validates impossible dates, times and recurrence",()=>{
 const base={...item(),kind:"event",id:"event",data:{id:"event",title:"일정",date:"2026-11-05",allDay:false,startTime:"09:00",endTime:"10:00"}};
 assert.deepEqual(decodeCloud("event_event",encodeCloud(base)).data,base.data);
 for (const patch of [{date:"2026-02-30"},{startTime:"28:00"},{endTime:"08:00"},{repeat:{frequency:"daily",interval:0}}]) assert.throws(()=>encodeCloud({...base,data:{...base.data,...patch}}));
});

test('note transport applies the shared body limit without truncating the local original',()=>{
 const record=item();record.data.body='x'.repeat(350001);const original=record.data.body;
 assert.throws(()=>encodeCloud(record));assert.equal(record.data.body,original);
 record.data.body='x'.repeat(350000);assert.equal(decodeCloud(`note_${record.id}`,encodeCloud(record)).data.body.length,350000);
});

test("journal common fields and preserved originals survive create/edit/delete cloud envelopes",()=>{
 for(const kind of ["책","영화","음악","애니메이션","게임","기타"]) {
  const data={id:"journal-test",title:"작품 😀",kind,rating:5,creator:"제작자",status:"completed",startDate:"2026-01-01",completedDate:"2026-11-05",artwork:"data:image/jpeg;base64,YQ==",tags:["감상","보관"],favorite:true,review:"보존할 기존 글",future:{nested:[1,true,"원본"]}};
  const record={...item(),kind:"journal",id:data.id,data};
  const before=structuredClone(record);
  assert.deepEqual(decodeCloud(`journal_${data.id}`,encodeCloud(record)).data,data);
  const edited={...record,data:{...data,title:"수정",rating:3},version:crypto.randomUUID()};
  assert.deepEqual(decodeCloud(`journal_${data.id}`,encodeCloud(edited)).data,edited.data);
  const deleted=decodeCloud(`journal_${data.id}`,encodeCloud({...edited,deleted:true}));
  assert.equal(deleted.deleted,true);assert.deepEqual(deleted.data,{id:data.id});assert.deepEqual(record,before);
 }
 const minimal={id:"old-journal",title:"기존 작품",kind:"영화",rating:0};
 assert.deepEqual(decodeCloud("journal_old-journal",encodeCloud({...item(),kind:"journal",id:minimal.id,data:minimal})).data,minimal);
 for(const patch of [{favorite:"true"},{creator:1},{tags:"태그"},{rating:1.5},{artwork:"bad"},{completedDate:"2026-02-30"}])
  assert.throws(()=>encodeCloud({...item(),kind:"journal",id:minimal.id,data:{...minimal,...patch}}));
});

test('duplicate server-ready metadata cannot cancel backoff or resend the same failed mutation',async()=>{
 const clock=fakeClock();const s=setup(()=>{throw {code:'unavailable'};},clock);
 s.ready();await s.engine.idle();const before={writes:s.writes.length,states:s.states.length,retryAt:s.engine.state.retryAt};
 for(let i=0;i<100;i++)s.ready();await s.engine.idle();
 assert.equal(s.writes.length,before.writes);assert.equal(s.states.length,before.states);assert.equal(s.engine.state.retryAt,before.retryAt);assert.deepEqual(clock.delays(),[2000]);
 clock.fire();await s.engine.idle();assert.equal(s.writes.length,before.writes+1);s.engine.stop();
});
test('idle wakeups do not publish equal sync status to the application',async()=>{
 const s=setup();s.setPending([]);s.ready();await s.engine.idle();const count=s.states.length;
 for(let i=0;i<30;i++)await s.engine.wake();assert.equal(s.states.length,count);assert.equal(s.writes.length,0);s.engine.stop();
});

test("confirmed echoes with the same token stay isolated by record", async () => {
  const first = item(), second = { ...item(), version: first.version };
  const s = setup(() => { throw new Error("commit response lost"); }, fakeClock());
  s.setPending([first, second]);
  s.ready();
  await s.engine.idle();
  s.doc(first);
  s.doc(second);
  await s.engine.idle();
  assert.deepEqual(s.acks.map(record => record.id), [first.id, second.id]);
  assert.equal(s.engine.state.pending, 0);
  s.engine.stop();
});

test('a matching version with altered journal content cannot acknowledge the pending original',async()=>{
 const s=setup(()=>{throw Error('send response lost');});
 const journal={...item(),kind:'journal',id:'journal-ack',data:{id:'journal-ack',title:'원본',kind:'영화',rating:4,memo:'보존',future:{v:1}}};
 s.setPending([journal]);s.ready();await s.engine.idle();
 s.doc({...journal,data:{...journal.data,memo:'다른 본문'}});await s.engine.idle();
 assert.equal(s.acks.length,0);assert.equal(s.engine.state.pending,1);assert.equal(s.received.length,1);
 s.doc(journal);await s.engine.idle();assert.equal(s.acks.length,1);assert.equal(s.engine.state.pending,0);s.engine.stop();
});
test('3502 received journals keep every original and coalesce statistics rather than scanning after every row',async()=>{
 let onRecord,onReady,pendingReads=0,conflictReads=0;const received=[];
 const engine=new SyncEngine({pending:async()=>{pendingReads++;return [];},conflicts:async()=>{conflictReads++;return [];},receive:async value=>received.push(value),acknowledge:async()=>{}},{watch(record,ready){onRecord=record;onReady=ready;return ()=>{};},send:async()=>{throw Error('unexpected upload');}},()=>{});
 engine.start();await engine.idle();const before={pendingReads,conflictReads};
 const rows=Array.from({length:3502},(_,i)=>({kind:'journal',id:'j'+i,version:crypto.randomUUID(),deleted:false,revision:0,baseVersion:'',data:{id:'j'+i,title:'작품'+i,kind:'애니메이션',rating:0,sp:'원본 SP',future:{row:i}}}));
 rows.forEach(onRecord);onReady();await engine.idle();
 assert.deepEqual(received,rows);assert.ok(pendingReads-before.pendingReads<=3);assert.ok(conflictReads-before.conflictReads<=3);engine.stop();
});
test('a confirmed deletion acknowledges its ID-only wire payload while retaining the local original until commit',async()=>{
 const s=setup(()=>{throw Error('response lost');}),deleted={...item(),deleted:true};s.setPending([deleted]);s.ready();await s.engine.idle();
 s.doc({...deleted,data:{id:deleted.id}});await s.engine.idle();assert.equal(s.acks.length,1);assert.equal(s.engine.state.pending,0);assert.equal(typeof deleted.data.body,'string');s.engine.stop();
});

test("new notes get a turn before a large journal import without starving other records",async()=>{
 const {prioritizeNotes}=await import("../src/core/sync-engine.ts");
 const records=["journal","event","note","note","note"].map((kind,id)=>({kind,id}));
 assert.deepEqual(prioritizeNotes(records).map(x=>x.id),[2,0,3,1,4]);
 assert.deepEqual(records.map(x=>x.id),[0,1,2,3,4]);
});
