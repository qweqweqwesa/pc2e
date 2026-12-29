import test from 'node:test';import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {executeBuildCommand} from '../scripts/build-command.mjs';
const sink={write(){}};
test('actual child output preserves split UTF-8 and captures only stdout',async()=>{
 const messages=[];
 const output=await executeBuildCommand(process.execPath,['-e',`const b=Buffer.from('경로');process.stdout.write(b.subarray(0,1));setTimeout(()=>{process.stdout.write(b.subarray(1));process.stderr.write('diagnostic');},20);`],{capture:true,writeLog:chunk=>messages.push(String(chunk)),stderr:sink});
 assert.equal(output,'경로');assert.ok(messages.join('').includes('diagnostic'));
});
test('silent child reports progress and completion removes the timer',async()=>{
 const messages=[];
 await executeBuildCommand(process.execPath,['-e','setTimeout(()=>{},80)'],{stdout:sink,stderr:sink,report:message=>messages.push(message),label:'silent test',progressOptions:{every:10}});
 assert.ok(messages.some(message=>message.includes('silent test')));const count=messages.length;await delay(30);assert.equal(messages.length,count);
});
test('child failures and missing executable reject without leaving a progress timer',async()=>{
 let canceled=0;const options={stdout:sink,stderr:sink,progressOptions:{interval:()=>7,cancel:()=>canceled++}};
 await assert.rejects(executeBuildCommand(process.execPath,['-e','process.exit(3)'],options),/exit 3/);
 await assert.rejects(executeBuildCommand('archive-nonexistent-test-executable',[],options),/ENOENT/);assert.equal(canceled,2);
});
test('quiet success hides both streams but keeps complete logs and captured stdout',async()=>{
 const terminal=[],log=[];const output=await executeBuildCommand(process.execPath,['-e',"process.stdout.write('metadata');process.stderr.write('compiler warning');"],{quiet:true,capture:true,stdout:{write:x=>terminal.push(x)},stderr:{write:x=>terminal.push(x)},writeLog:x=>log.push(x)});
 assert.equal(output,'metadata');assert.deepEqual(terminal,[]);assert.ok(log.join('').includes('compiler warning'));
});
test('quiet failure retains Rust panic details without preceding successful compilation noise',async()=>{
 const terminal=[],log=[];
 const child=`console.log('Compiling sample');console.log('test good ... ok');console.error("failures:\\n---- tests::loopback stdout ----\\nthread 'tests::loopback' panicked at src/lib.rs:403:10:\\nConnectionReset 10054\\nfailures:\\n    tests::loopback\\ntest result: FAILED. 6 passed; 1 failed");process.exitCode=101;`;
 await assert.rejects(executeBuildCommand(process.execPath,['-e',child],{quiet:true,stdout:{write:x=>terminal.push(x)},stderr:{write:x=>terminal.push(x)},writeLog:x=>log.push(x)}),error=>{
  assert.match(error.message,/exit 101/);assert.match(error.diagnostics,/ConnectionReset 10054/);assert.match(error.diagnostics,/src\/lib.rs:403/);assert.ok(!error.diagnostics.includes('Compiling sample'));return true;
 });
 assert.deepEqual(terminal,[]);assert.ok(log.join('').includes('Compiling sample'));
});
test('quiet stderr reconstructs split UTF-8 compiler errors',async()=>{
 const output=[];
 await assert.rejects(executeBuildCommand(process.execPath,['-e',`const b=Buffer.from('error: 연결 오류');process.stderr.write(b.subarray(0,8));setTimeout(()=>{process.stderr.write(b.subarray(8));process.exitCode=1;},20);`],{quiet:true,writeLog:x=>output.push(x)}),error=>{assert.equal(error.diagnostics,'error: 연결 오류');return true;});
 assert.equal(output.join(''),'error: 연결 오류');
});
test('failure diagnostics stay bounded while the complete child output is logged',async()=>{
 let logged=0;
 await assert.rejects(executeBuildCommand(process.execPath,['-e',`process.stdout.write('x'.repeat(400000)+'\\n');process.stderr.write('error[E0599]: missing method\\n at src/core.rs:10');process.exitCode=1;`],{quiet:true,writeLog:x=>logged+=x.length}),error=>{assert.match(error.diagnostics,/error\[E0599\]/);assert.ok(error.diagnostics.length<2000);return true;});
 assert.ok(logged>400000);
});
