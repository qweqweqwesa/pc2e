import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFeedback} from '../src/lib/app-feedback.ts';
test('feedback coalesces repeats without mutating history',()=>{
 const first=appendFeedback([], '  복사했습니다.  ',1,100);
 const before=structuredClone(first);
 const next=appendFeedback(first,'복사했습니다.',2,200);
 assert.deepEqual(first,before);assert.equal(next.length,1);assert.equal(next[0].count,2);assert.equal(next[0].id,2);assert.equal(next[0].at,200);
 const third=appendFeedback(appendFeedback(next,'다른 안내',3,300),'복사했습니다.',4,400);
 assert.equal(third[0].count,3);assert.equal(third.length,2);
});
test('feedback bounds memory and handles empty and long messages',()=>{
 let entries=[];for(let i=1;i<=100;i++)entries=appendFeedback(entries,'안내 '+i,i,i);
 assert.equal(entries.length,30);assert.equal(entries[0].id,100);assert.equal(entries.at(-1).id,71);
 assert.equal(appendFeedback(entries,'   ',101,101),entries);
 assert.equal(appendFeedback([], 'a'.repeat(9000),1,1)[0].message.length,6000);
});
