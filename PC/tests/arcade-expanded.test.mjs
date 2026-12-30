import test from 'node:test';
import assert from 'node:assert/strict';
import {newBreakout,stepBreakout,movePaddle,validBreakout} from '../src/lib/arcade/breakout.ts';
test('breakout: paddle clamps, inactive game stays unchanged, long frames bounded',()=>{
 const s=newBreakout();assert.ok(validBreakout(s));assert.equal(stepBreakout(s,10),s);assert.equal(movePaddle(s,0).paddle,46);assert.equal(movePaddle(s,900).x,434);
 const playing={...s,ready:false};assert.deepEqual(stepBreakout(playing,10),stepBreakout(playing,.05));assert.equal(stepBreakout(playing,NaN),playing);assert.equal(validBreakout({...s,bricks:[1]}),false);
});
test('breakout: paddle bounce, miss, last life and brick stage transitions',()=>{
 let s={...newBreakout(),ready:false,y:547,vy:280};let n=stepBreakout(s,.02);assert.ok(n.vy<0);assert.equal(s.y,547);
 n=stepBreakout({...s,x:20,y:606,lives:1},.02);assert.equal(n.lives,0);assert.equal(n.over,true);assert.ok(validBreakout(n));
 const bricks=Array(48).fill(0);bricks[0]=1;s={...newBreakout(),ready:false,x:30,y:36,vx:0,vy:280,bricks};n=stepBreakout(s,.025);assert.equal(n.level,2);assert.equal(n.score,210);assert.equal(n.ready,true);assert.equal(n.bricks.reduce((a,b)=>a+b),48);assert.ok(validBreakout(n));
 n=stepBreakout({...s,level:5},.025);assert.equal(n.over,true);assert.equal(n.score,1010);
});
