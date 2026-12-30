import test from 'node:test';import assert from 'node:assert/strict';
import {startBuildProgress} from '../scripts/build-progress.mjs';
test('silence reports elapsed time, output resets idle time, completion cancels reports',()=>{
 let clock=0,tick,canceled=false;const messages=[];
 const progress=startBuildProgress('cargo build',message=>messages.push(message),{now:()=>clock,interval:callback=>{tick=callback;return 7;},cancel:token=>{assert.equal(token,7);canceled=true;},every:10000});
 clock=9999;tick();assert.equal(messages.length,0);clock=10000;tick();assert.match(messages[0],/cargo build.*10초/);
 clock=12000;progress.activity();clock=20000;tick();assert.equal(messages.length,1);
 clock=22000;tick();assert.match(messages[1],/22초.*10초/);progress.stop();assert.equal(canceled,true);clock=50000;tick();assert.equal(messages.length,2);progress.stop();
});

test('stage percentages remain fixed during compilation and reach 100 only on success',async()=>{
 const {createBuildDisplay}=await import('../scripts/build-progress.mjs');
 let clock=0;const output=[];const display=createBuildDisplay({stdout:{isTTY:true,write:x=>output.push(x)},stderr:{write(){throw Error('unexpected failure');}},now:()=>clock});
 display.stage(60,'앱 컴파일');clock=900000;display.pulse();
 assert.ok(output.join('').includes('[60%] 앱 컴파일 · 경과 900초'));assert.ok(!output.join('').includes('100%'));
 assert.throws(()=>display.stage(59,'backwards'));assert.throws(()=>display.stage(100,'early completion'));
 display.stage(97,'반영');display.complete();const length=output.length;display.pulse();assert.equal(output.length,length);assert.ok(output.join('').includes('[100%]'));
});
test('failure clears progress, shows diagnostics once and never reports completion',async()=>{
 const {createBuildDisplay}=await import('../scripts/build-progress.mjs');
 const terminal=[],errors=[];const display=createBuildDisplay({stdout:{isTTY:true,write:x=>terminal.push(x)},stderr:{write:x=>errors.push(x)}});
 display.stage(55,'로그인 검사');display.fail('exit 101','ConnectionReset','Archive/logs/build.log');const length=terminal.length;
 display.pulse();display.complete();display.fail('again');assert.equal(terminal.length,length);assert.equal(errors.length,1);
 assert.match(errors[0],/로그인 검사 \(55%\)/);assert.match(errors[0],/ConnectionReset/);assert.match(errors[0],/Archive\/logs\/build.log/);assert.equal(terminal.at(-1),'\r\x1b[2K');assert.ok(!terminal.join('').includes('[100%]'));
});
test('noninteractive output has one line per stage without repeated idle output',async()=>{
 const {createBuildDisplay}=await import('../scripts/build-progress.mjs');
 const lines=[];const display=createBuildDisplay({stdout:{isTTY:false,write:x=>lines.push(x)},stderr:{write(){}}});
 display.stage(10,'확인');display.pulse();display.pulse();display.stage(60,'컴파일');assert.deepEqual(lines,['[10%] 확인\n','[60%] 컴파일\n']);
});
