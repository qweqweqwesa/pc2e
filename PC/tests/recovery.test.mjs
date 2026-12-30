import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const bundle = await build({
  stdin: {
    contents: 'export {Collection,getDataStatus,subscribeDataStatus,beginExternalWrite} from "./src/core/data-store.ts"',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "recovery-fixtures",
      setup(b) {
        b.onResolve(
          { filter: /repository$|desktop$|^react$|@tauri-apps\/api\/core/ },
          (a) => ({ path: a.path, namespace: "fixture" }),
        );
        b.onLoad({ filter: /.*/, namespace: "fixture" }, (a) => ({
          contents: a.path.endsWith("repository")
            ? "export const repository=globalThis.__recoveryRepo"
            : a.path.endsWith("desktop")
              ? "export const isDesktop=true"
              : a.path === "react"
                ? "export const useSyncExternalStore=()=>{}"
                : "export const invoke=(...a)=>globalThis.__recoveryInvoke(...a)",
          loader: "js",
        }));
      },
    },
  ],
});
let sequence = 0;
async function setup(kind = "note") {
  const events = [],
    rows = [];
  let disk = [];
  let failDraft = false,
    failPatch = false;
  globalThis.__recoveryRepo = {
    session: () => ({ epoch: "one" }),
    list: async () => rows,
    put: async (k, data) => {
      events.push("commit");
      const row = { id: data.id, data, revision: 1 };
      rows.push(row);
      return row;
    },
    remove: async (kind, id, revision) => {
      const index = rows.findIndex((row) => row.id === id && row.revision === revision);
      if (index < 0) throw Error("conflict");
      events.push(["remove", id]);
      rows.splice(index, 1);
    },
    patch: async (k, id, patch, expected) => {
      events.push(["patch", expected]);
      if (failPatch) throw Error("conflict");
      return { id, data: { id, ...patch }, revision: 2 };
    },
  };
  globalThis.__recoveryInvoke = async (cmd, args) => {
    assert.equal(cmd, "core_draft");
    if (args.operations) {
      events.push("draft");
      if (failDraft) throw Error("disk full");
      disk = structuredClone(args.operations);
      return null;
    }
    return structuredClone(disk);
  };
  const { Collection,getDataStatus,subscribeDataStatus,beginExternalWrite } = await import(
    "data:text/javascript;base64," +
      Buffer.from(bundle.outputFiles[0].text + "\n//" + sequence++).toString(
        "base64",
      )
  );
  const store = new Collection(kind);
  return {
    store,getDataStatus,subscribeDataStatus,beginExternalWrite,
    events,
    rows,
    disk: () => disk,
    failDraft: (v) => (failDraft = v),
    failPatch: (v) => (failPatch = v),
    setDisk: (v) => (disk = v),
  };
}
test("draft must succeed before DB write and is cleared after commit", async () => {
  const f = await setup();
  f.store.create({ id: "n", title: "draft" });
  await f.store.waitIdle();
  assert.deepEqual(f.events, ["draft", "commit", "draft"]);
  assert.deepEqual(f.disk(), []);
});
test("draft persistence failure keeps edits and blocks the DB mutation", async () => {
  const f = await setup();
  f.failDraft(true);
  f.store.create({ id: "n", title: "keep" });
  await f.store.waitIdle();
  assert.equal(f.rows.length, 0);
  assert.equal(f.store.items[0].title, "keep");
  assert.match(f.store.error, /disk full/);
  f.failDraft(false);
  await f.store.retry();
  assert.equal(f.rows.length, 1);
});
test("restart loads draft without automatically applying it", async () => {
  const f = await setup();
  f.setDisk([{ type: "create", id: "n", data: { id: "n", title: "recover" } }]);
  await f.store.recoverDraft();
  assert.equal(f.rows.length, 0);
  assert.equal(f.store.items[0].title, "recover");
  assert.ok(f.store.error);
  await f.store.retry();
  assert.equal(f.rows.length, 1);
});
test("retry preserves original compare value instead of forcing a new value", async () => {
  const f = await setup();
  f.rows.push({ id: "n", data: { id: "n", title: "base" }, revision: 1 });
  await f.store.load();
  f.failPatch(true);
  f.store.patch("n", { title: "mine" });
  await f.store.waitIdle();
  f.rows[0] = {
    id: "n",
    data: { id: "n", title: "other window" },
    revision: 2,
  };
  await f.store.retry();
  assert.deepEqual(
    f.events.filter((x) => Array.isArray(x)),
    [
      ["patch", { title: "base" }],
      ["patch", { title: "base" }],
    ],
  );
  assert.ok(f.store.error);
});
test("edits made after an error also update the durable draft", async () => {
  const f = await setup();
  f.rows.push({ id: "n", data: { id: "n", title: "base" }, revision: 1 });
  await f.store.load();
  f.failPatch(true);
  f.store.patch("n", { title: "first" });
  await f.store.waitIdle();
  f.store.patch("n", { title: "second" });
  await f.store.waitIdle();
  assert.equal(f.disk().at(-1).patch.title, "second");
});

test("journal creation stamps metadata before its durable draft, and new entries append in order", async () => {
  const f = await setup("journal");
  f.store.create({id:"first",title:"첫 작품",kind:"만화",rating:0,memo:"짧은 메모",sp:"2"});
  f.store.create({id:"second",title:"다음 작품",kind:"드라마",rating:0});
  await f.store.waitIdle();
  assert.equal(f.rows.length,2);
  const [first,second]=f.rows.map(row=>row.data);
  assert.match(first.addedAt,/^\d{4}-\d{2}-\d{2}T/);
  assert.equal(first.updatedAt,first.addedAt);
  assert.equal(first.orderKey,`1:${first.addedAt}:first`);
  assert.ok(first.orderKey<second.orderKey);
  assert.equal(first.memo,"짧은 메모");assert.equal(first.sp,"2");
  assert.deepEqual(f.disk(),[]);
});
test("failed journal edits retain new fields and preserve immutable original date/order in the durable queue", async () => {
  const f=await setup("journal");
  const original={id:"old",title:"기존",kind:"애니메이션",rating:0,addedAt:"2026-05-28",orderKey:"0:00000005",sourceNumber:5,future:{keep:true}};
  f.rows.push({id:original.id,data:original,revision:1});await f.store.load();f.failPatch(true);
  f.store.patch("old",{memo:"편집",ova:"3",addedAt:"2026-11-05",orderKey:"0:00000001",sourceNumber:1},original);
  await f.store.waitIdle();
  const patch=f.disk()[0].patch;
  assert.equal(patch.memo,"편집");assert.equal(patch.ova,"3");assert.ok(patch.updatedAt);
  for(const key of ["addedAt","orderKey","sourceNumber","future"])assert.equal(key in patch,false);
  assert.equal(f.store.items[0].addedAt,"2026-05-28");
  assert.equal(f.store.items[0].orderKey,"0:00000005");
  assert.equal(f.store.items[0].sourceNumber,5);
  assert.ok(f.store.error);
});

test("identical full snapshots keep references and notifications stable while accepting new revisions", async()=>{
 const f=await setup();f.rows.push({id:"n",revision:1,data:{id:"n",title:"same",unknown:{nested:[1,"x"]}}});
 let notices=0;f.store.subscribe(()=>notices++);await f.store.load();const snapshot=f.store.items, item=snapshot[0];
 for(let i=2;i<12;i++){f.rows[0]={...f.rows[0],revision:i,data:structuredClone(item)};await f.store.load();}
 assert.equal(notices,1);assert.equal(f.store.items,snapshot);assert.equal(f.store.items[0],item);assert.equal(f.store.records.get("n").revision,11);
 f.rows[0].data={...item,unknown:{nested:[1,"changed"]}};await f.store.load();assert.equal(notices,2);assert.equal(f.store.items[0].unknown.nested[1],"changed");
});
test("acknowledging an optimistic edit does not republish the same visible list",async()=>{
 const f=await setup();f.rows.push({id:"n",revision:1,data:{id:"n",title:"before"}});await f.store.load();let notices=0;f.store.subscribe(()=>notices++);
 f.store.patch("n",{title:"after"});const optimistic=f.store.items;await f.store.waitIdle();assert.equal(f.store.error,"");assert.equal(notices,1);assert.equal(f.store.items,optimistic);assert.equal(f.store.records.get("n").revision,2);
});
test("status snapshots only notify real transitions, including pending work",async()=>{
 const f=await setup();let notices=0;f.subscribeDataStatus(()=>notices++);const original=f.getDataStatus();await f.store.load();await f.store.load();assert.equal(f.getDataStatus(),original);assert.equal(notices,0);
 const end=f.beginExternalWrite();assert.equal(f.getDataStatus().pending,1);assert.equal(notices,1);await f.store.load();assert.equal(notices,1);end();end();assert.equal(f.getDataStatus().pending,0);assert.equal(notices,2);
});


test("bulk note purge compares all selected originals before enqueuing and uses durable writes", async () => {
  const f = await setup();
  f.rows.push(
    { id: "a", data: { id: "a", deleted: true }, revision: 1 },
    { id: "b", data: { id: "b", deleted: true, future: { keep: true } }, revision: 2 },
  );
  await f.store.load();
  const [a, b] = f.store.getSnapshot();
  assert.throws(() => f.store.removeMany([a, { ...b, future: { keep: false } }]));
  assert.deepEqual(f.events, []);
  assert.equal(f.rows.length, 2);
  f.store.removeMany([a, b]);
  await f.store.waitIdle();
  assert.deepEqual(f.events.filter(Array.isArray), [["remove", "a"], ["remove", "b"]]);
  assert.equal(f.events[0], "draft");
  assert.deepEqual(f.rows, []);
  assert.deepEqual(f.disk(), []);
});
