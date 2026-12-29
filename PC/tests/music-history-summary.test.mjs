import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {execFileSync} from 'node:child_process';
let sequence=0;
async function fixture(desktop=true){
 const state={epoch:'one',records:[],result:{record:null,statistics:{},legacy:[]},calls:[],after:null};globalThis.__history=state;
 const built=await build({stdin:{contents:'export * from "./src/core/music-history";',loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,format:'esm',plugins:[{name:'history-ports',setup(b){b.onResolve({filter:/^\.\/repository$|\/desktop$|@tauri-apps\/api\/core/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path.endsWith('repository')?'export const repository={session:()=>({epoch:globalThis.__history.epoch}),list:async()=>globalThis.__history.records};':a.path.endsWith('desktop')?`export const isDesktop=${desktop};`:'export async function invoke(cmd,args){const f=globalThis.__history;f.calls.push({cmd,args});await f.after?.();return f.result;}',loader:'js'}));}}]});
 const module=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n//'+sequence++).toString('base64'));return {state,...module};
}
test('native startup requests one summary and preserves playback state revision and legacy statistics',async()=>{
 const f=await fixture();f.state.result={record:{id:'player-state-v1',revision:73,data:{id:'player-state-v1',recordType:'playback_state',playback:{position:11}}},statistics:{song:{count:20,lastPlayed:'2026-11-01T00:00:00.000Z'}},legacy:[{id:'old',revision:1,data:{id:'old',trackId:'song',playedAt:'November 2, 2026'}}]};
 const result=await f.loadMusicHistory();assert.equal(f.state.calls.length,1);assert.deepEqual(f.state.calls[0],{cmd:'core_music_history',args:{session:'one'}});assert.equal(result.record.revision,73);assert.equal(result.statistics.song.count,21);assert.equal(result.statistics.song.lastPlayed,'November 2, 2026');
});
test('a late native result from another account is rejected',async()=>{const f=await fixture();f.state.after=()=>{f.state.epoch='two';};await assert.rejects(f.loadMusicHistory(),/계정이 변경/);});
test('SQLite aggregate plus legacy fallback exactly matches the original JS parser without deleting history',async()=>{
 const {mergeHistoryStatistics}=await fixture();const records=Array.from({length:12000},(_,i)=>({id:'r'+i,trackId:'song'+(i%50),playedAt:new Date(Date.UTC(2026,0,1)+i*1000).toISOString(),unknown:{preserve:true}}));
 records.push(...['November 3, 2026','2026-01-02T12:00:00+09:00','nonsense','2026-02-30T00:00:00.000Z'].map((playedAt,i)=>({id:'old'+i,trackId:'song0',playedAt})),{id:'number',trackId:3,playedAt:'2026-11-01T00:00:00.000Z'},{id:'special',trackId:'__proto__',playedAt:'2026-11-01T00:00:00.000Z'},{id:'player-state-v1',recordType:'playback_state',playback:{position:12}});
 const python=String.raw`import sys,json,re,sqlite3
from pathlib import Path
records=json.load(sys.stdin.buffer);source=Path('crates/archive-core/src/lib.rs').read_text(encoding="utf-8")
canonical=re.search(r'const MUSIC_HISTORY_CANONICAL:&str = "([^"]+)";',source).group(1)
queries=re.findall(r'let query=format!\("([^"]+)"\);',source)
queries=[q.replace('{canonical}',canonical) for q in queries[:2]]
db=sqlite3.connect(':memory:');db.executescript(Path('crates/archive-core/src/schema.sql').read_text(encoding="utf-8"))
for item in records:db.execute('INSERT INTO records(scope,kind,id,data,revision,local_version) VALUES(?,?,?,?,?,?)',('shared','play_history',item['id'],json.dumps(item),1,'version'))
before=list(db.iterdump());stats={key:{'count':count,'lastPlayed':last} for key,count,last in db.execute(queries[0],('shared',))};legacy=[{'id':id,'data':json.loads(data),'revision':revision} for id,data,revision in db.execute(queries[1],('shared',))]
assert before==list(db.iterdump());print(json.dumps({'statistics':stats,'legacy':legacy}))`;
 const summary=JSON.parse(execFileSync('python',['-c',python],{input:JSON.stringify(records),maxBuffer:8*1024*1024}).toString());
 const {playStatistics}=await import('../src/lib/smart-playlist.ts');assert.deepEqual(mergeHistoryStatistics(summary.statistics,summary.legacy),playStatistics(records));assert.equal(Object.keys(summary.statistics).length,51);assert.ok(summary.legacy.length<12);
});
