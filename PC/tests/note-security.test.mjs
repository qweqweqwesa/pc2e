import test from 'node:test';import assert from 'node:assert/strict';
import {createNote,isNote} from '../src/lib/model.ts';
import {lockNote,unlockNote} from '../src/lib/note-crypto.ts';
import {calculateNote} from '../src/lib/note-math.ts';
test('locked content authenticates the password and note ID and leaves no readable body in the current record',async()=>{
 const note={...createNote('제목'),body:'비밀 내용',extra:'추가 비밀',tasks:[{id:'one',text:'비밀 할 일',done:false}]};
 const patch=await lockNote(note,'test-password'),locked={...note,...patch};
 assert.ok(isNote(locked));assert.equal(locked.body,'');assert.equal(locked.extra,'');assert.deepEqual(locked.tasks,[]);assert.ok(!JSON.stringify(locked).includes('비밀'));
 assert.equal((await unlockNote(locked,'test-password')).body,'비밀 내용');
 await assert.rejects(unlockNote(locked,'wrong-password'));
 await assert.rejects(unlockNote({...locked,id:crypto.randomUUID()},'test-password'));
});
test('locking does not leave unsupported attachments unencrypted',async()=>{await assert.rejects(lockNote({...createNote(),attachments:[{}]},'test-password'));});
test('math evaluation is deterministic and does not execute JavaScript',()=>{assert.equal(calculateNote('(12000+3500)/2'),7750);assert.equal(calculateNote('sqrt(81)+2^3'),17);assert.equal(calculateNote('-2^2'),-4);for(const s of ['globalThis','1/0','sin(','Math.random()','9'.repeat(201)])assert.throws(()=>calculateNote(s));});
