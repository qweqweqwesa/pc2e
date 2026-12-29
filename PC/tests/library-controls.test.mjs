import test from "node:test";
import assert from "node:assert/strict";
import {albumFocusIndex,dayStep,thumbnailSize} from "../src/lib/library-controls.ts";
const tiles=Array.from({length:8},(_,i)=>({
  getBoundingClientRect:()=>({top:[0,520,720][Math.floor(i/3)],left:(i%3)*160,height:150})
}));
test("Album arrows follow visual columns across an expanded album",()=>{
 assert.equal(albumFocusIndex("ArrowDown",1,tiles),4);
 assert.equal(albumFocusIndex("ArrowDown",5,tiles),7);
 assert.equal(albumFocusIndex("ArrowUp",6,tiles),3);
});
test("Album navigation respects edges and leaves playback keys alone",()=>{
 assert.equal(albumFocusIndex("ArrowUp",0,tiles),0);
 assert.equal(albumFocusIndex("ArrowRight",7,tiles),7);
 assert.equal(albumFocusIndex("End",2,tiles),7);
 assert.equal(albumFocusIndex("Home",4,tiles),0);
 assert.equal(albumFocusIndex("Enter",3,tiles),undefined);
});
test("Calendar arrows move exactly a day or a week",()=>{
 assert.deepEqual(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Enter"].map(dayStep),[-1,1,-7,7,0]);
});
test("Photos recover a valid grid after invalid stored settings",()=>{
 for(const v of ["-1","NaN","", "380","151"])assert.equal(thumbnailSize(v),180);
 for(const v of [120,150,180,210,240])assert.equal(thumbnailSize(String(v)),v);
});
