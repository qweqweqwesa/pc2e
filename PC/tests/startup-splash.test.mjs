import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const require=createRequire(import.meta.url),dir=await mkdtemp(join(tmpdir(),'archive-startup-')),out=join(dir,'splash.cjs');
let StartupNotice;
try {
 await build({entryPoints:['src/components/StartupSplash.tsx'],outfile:out,bundle:true,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'startup-ports',setup(b){
 b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:require.resolve(a.path),external:true}));
 b.onResolve({filter:/\.\/Controls$/},a=>({path:a.path,namespace:'window-controls'}));
 b.onLoad({filter:/.*/,namespace:'window-controls'},()=>({contents:'export const TrafficLights=()=>null;',loader:'js'}));
 }}]});({StartupNotice}=require(out));
}finally{await rm(dir,{recursive:true,force:true});}
test("login recovery stays actionable without an icon or loading indicator", () => {
 const html = renderToStaticMarkup(createElement(StartupNotice, {message:"로그인을 확인하지 못했습니다."},
   createElement("button", {}, "로그인 없이 계속")));
 assert.match(html, /role="alert"/);
 assert.match(html, /로그인 없이 계속/);
 assert.doesNotMatch(html, /<img|<progress/);
});
test("the first HTML has no startup image or loading UI", async () => {
 const html = await readFile("index.html", "utf8");
 assert.match(html, /<div id="root"><\/div>/);
 assert.doesNotMatch(html, /<img|<progress|aria-busy|startup\.svg/);
});
test("the main window is hidden until the application or a recovery screen commits", async () => {
 const config = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
 const entry = await readFile("src/main.tsx", "utf8");
 const boot = await readFile("src-tauri/src/boot.rs", "utf8");
 const native = await readFile("src-tauri/src/lib.rs", "utf8");
 assert.equal(config.app.windows.find(w => w.label === "main").visible, false);
 assert.match(entry, /useEffect\(revealMainWindow, \[\]\)/);
 assert.match(entry, /<StartupVisible>\s*<App key=/);
 assert.match(entry, /<StartupVisible><StartupRecovery/);
 assert.match(boot, /core_boot_reveal[\s\S]+window\.show\(\)/);
 assert.match(native, /if !app.state::<boot::StartupWindow>\(\)\.is_ready\(\) \{ return; \}/);
});
