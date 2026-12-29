import {PackGate,assetUrl} from "./MapPack";
import {offlineFile,events,profiles,types,palette,guidance,type Zone,type Mode} from "./navigation";
import {DriveMap,PickMap,type Area} from "./DriveMap";
import {Roads,searchPlaces,degrees,type Place} from "./offlineRoads";
import { useEffect, useMemo, useRef, useState } from "react";
import "./drive.css";

type Course={id:number,name:string,region:string,credit:string,info:string,tags:string,cues:number[][],points:number[]};
type Point=[number,number];

function decode(data:number[]):Point[]{
  let a=0,b=0;
  const pts:Point[]=[];
  for(let i=0;i<data.length;i+=2) pts.push([(a+=data[i])/1e5,(b+=data[i+1])/1e5]);
  return pts;
}
function geometry(pts:Point[]){
  const [lat,lon]=pts[0],originX=(1+lon/180)*8388608,originY=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*8388608;
  const unit=20015114/8388608*Math.cos(lat*Math.PI/180);
  let left=0,right=0,top=0,bottom=0,total=0,px=0,py=0;
  const path=pts.map(([a,b])=>{
    const x=((1+b/180)*8388608-originX)*unit,y=((1-Math.asinh(Math.tan(a*Math.PI/180))/Math.PI)*8388608-originY)*unit;
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    total+=Math.hypot(x-px,y-py);px=x;py=y;
    return {x,y,d:total};
  });
  const cues:{d:number;text:string;right:boolean}[]=[];
  let before=0,after=1;
  for(let i=1;i<path.length-1;i++){
    const p=path[i];
    if(p.d<45||total-p.d<45||p.d-(cues.at(-1)?.d??-100)<95)continue;
    while(path[before+1].d<p.d-30)before++;
    while(after<path.length-1&&path[after].d<p.d+30)after++;
    const a=path[before],b=path[after];
    const turn=(Math.atan2(b.y-p.y,b.x-p.x)-Math.atan2(p.y-a.y,p.x-a.x))*180/Math.PI;
    const delta=(turn+540)%360-180;
    if(Math.abs(delta)>42)cues.push({d:p.d,right:delta>0,text:Math.abs(delta)>155?"유턴하세요.":Math.abs(delta)>68?(delta>0?"우회전하세요.":"좌회전하세요."):delta>0?"오른쪽 커브에 주의하세요.":"왼쪽 커브에 주의하세요."});
  }
  return {path,total,originX,originY,unit,left,right,top,bottom,cues};
}
function nativeVoice(){
 return (window as Window & {webkit?:{messageHandlers?:{driveVoice?:{postMessage:(text:string)=>void}}}}).webkit?.messageHandlers?.driveVoice;
}
function speak(text:string){
  const native=nativeVoice();
  if(native){native.postMessage(text);return true}
  const engine=window.speechSynthesis;
  const voice=engine?.getVoices?.().find(v=>v.localService&&v.lang.startsWith("ko"));
  if(!voice)return false;
  const line=new SpeechSynthesisUtterance(text);
  line.voice=voice;line.lang=voice.lang;engine.cancel();engine.speak(line);return true;
}
function CourseSymbol(){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const raw=atob("////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////Af///wH///8B////Af///wH///8B////Af///wH///8B////Af///wH///8B////Af///wG80MECfrGMBnCohwpuoYINaZ+BEGabfhJnnH4TZZp/E2WZfxNlmX8TZZl/E2WZfxNlmn8TZ5x+E2abfhJpn4EQbqGCDXCmhgp+sowGvNDBAv///wH///8B////Af///wH///8B////Af///wH///8B////Af///wH///8B////Af///wH///8B////AP///wD///8B////Af///wH///8B////AW+ihApjmH0WX5R8Kl6VeUdflnpmXpR5e1yTeX9ckniHW5J4mFuSeKtck3i/XJR4zVyTeNhbk3jhW5J46VuSeOtbknjsW5J47FuReOxbkXjsW5J47FuSeOxbknjrW5J46VuTeOFck3jYXJN4zVyTeL9bknirW5J4mFySeIdck3l/XpR5e1+WemZelXlHX5R8KmOYfRZuooQK////Af///wH///8B////Af///wH///8A////AP///wH///8B////AW6fhAtdlHlzXJN41luRePFakHj1WpB4/FqQeP9akXj/WpF4/1uSeP9bknj/XJN4/1yTeP9ck3j/XZR4/12WeP9fl3j/X5d4/1+YeP9fmHj/YJl4/2CZeP9fmHj/X5h4/1+XeP9fl3j/XZZ4/12UeP9ck3j/XJN4/1ySeP9bknj/W5J4/1qReP9akXj/WpB4/1qQePxakHj1W5F48VuSeNZdlHlzbJ6EC////wH///8B////Af///wD///8A////Af///wFypIgIXJN4sFqReP9clHj/YJp4/2OdeP9loHj/Z6N4/2qmeP9sqXj/bat4/26ueP9vr3j/cbF4/3KyeP9ys3j/crN4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3KzeP9ys3j/crN4/3KyeP9xsXj/b694/26ueP9tq3j/a6l4/2qmeP9no3j/ZaB4/2OdeP9gmnj/XJR4/1qReP9bk3ivdaWLB////wH///8B////AP///wD///8B////AV2VeXNbkXj/YZt4/3GweP9ztHj/dLV4/3S2eP90tnj/dLZ4/3S1eP90tXj/dLV4/3O1eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztXj/dLV4/3S1eP90tXj/dLZ4/3S2eP90tnj/dLV4/3O0eP9xsHj/YZt4/1qReP9clHly////Af///wH///8A////AP///wFuooQLXJN41FyTeP9wsHj/dLV4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3S1eP9wsHj/XJN4/1yTeNNvo4UK////Af///wD///8A////AWOZfxVbkXjvYZp4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9hmnj/W5F472OYfRX///8B////AP///wD///8BXZR6KlqQePVjnXj/dLV4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/dLV4/2OdeP9akHj1XpR7Kv///wH///8A////AP///wFflnhHWpB4/WWgeP90tXj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9usXT/brFz/3K0d/9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ys3f/brFz/3Gzdv9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP90tXj/ZaB4/1qQeP1flXlH////Af///wD///8A////AV+WeWdakXj/Z6R4/3S2eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/cLN1/67Usv+42bv/c7R4/3K0d/9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/cbN2/3u4gf+/3MH/g72I/3Czdf9ztHj/c7R4/3O0eP9ztHj/c7R4/3S2eP9no3j/WpB4/16Wemb///8B////AP///wD///8BXZV5fFqReP9qpnj/dLZ4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/22xcv+cyp////////////+q0q3/bbBy/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9tsXL/wN3C///////O5dD/b7J0/3O0eP9ztHj/c7R4/3O0eP9ztHj/dLZ4/2mmeP9akXj/XpV5fP///wH///8A////AP///wFcknl/WpF4/2upeP90tXj/c7R4/3O0eP9ztHj/c7R4/3O0eP9xs3b/erh//+fy5/////////////H38f+DvIf/cLJ1/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/b7J0/5LFlf/8/fz///////////+ey6H/bbFz/3O0eP9ztHj/c7R4/3O0eP90tXj/a6l4/1qReP9cknl/////Af///wD///8A////AVySeIdbknj/bat4/3S1eP9ztHj/c7R4/3O0eP9ztHj/c7R4/22xc/+93MD//////////////////////83kz/9vsnT/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9xs3b/1+rZ/////////////////+Pw5P91tnr/crR3/3O0eP9ztHj/c7R4/3S1eP9tq3j/W5J4/1ySeIf///8B////AP///wD///8BW5J4mVuSeP9urXj/dLV4/3O0eP9ztHj/c7R4/3O0eP9vsnT/jMGQ//r8+v///////////////////////v/+/5jIm/9usXP/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/brJ0/5XGmP/9/v3//////////////////////6HNpP9tsXL/c7R4/3O0eP9ztHj/dLV4/26teP9bknj/WpJ4mP///wH///8A////AP///wFbk3isXJN4/3CveP9ztXj/c7R4/3O0eP9ztHj/c7R4/26ydP/O5dD/////////////////////////////////3O3e/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9usXP/xN/H////////////////////////////0efT/3Cydf9ztHj/c7R4/3O0eP9ztXj/cK94/1yTeP9bknir////Af///wD///8Af7OOBlyTeMBck3j/cbF4/3O0eP9ztHj/c7R4/3O0eP9vsnT/jcKR//v9+//////////////////////////////////+////mMic/26xc/9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/crR3/3e2e//r9ez////////////////////////////1+vb/fbmC/3Kzd/9ztHj/c7R4/3O0eP9xsXj/XJN4/1uTeL99sI4G////AP///wBypoUKXJN4zVyTeP9ysnj/c7R4/3O0eP9ztHj/c7R4/22xcv/B3sP////////////////////////////////////////////Q5tL/b7J1/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9xs3b/hL2J//j7+P////////////////////////////7+/v+XyJv/b7J0/3O0eP9ztHj/c7R4/3KyeP9ck3j/XJN4zHKmhQr///8A////AG2kgA1clHjZXZV4/3KzeP9ztHj/c7R4/3O0eP9ys3f/ebd+/+327v////////////////////////////////////////////f69/+Bu4b/cbN2/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3Czdf+KwI7/+vz6/////////////////////////////////5/Mo/9tsXP/c7R4/3O0eP9ztHj/crN4/12VeP9ck3jXa6KEDf///wD///8Aap6AEFyTeOJelnj/crN4/3O0eP9ztHj/c7R4/26xc/+ZyZz//v/+/////////////////////////////////////////////////6nRrP9ssHL/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/crN3/3m3fv/t9e7////////////////////////////4+/j/hr6K/3Czdv9ztHj/c7R4/3O0eP9ys3j/XpZ4/1yTeOFqnoAQ////AP///wBnm4ESW5J46l+XeP9ytHj/c7R4/3O0eP9ztHj/bLBx/7vbvf//////////////////////////////////////////////////////x+HJ/26ydP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9xs3b/cbN2/3O0eP9ztHj/brJ0/63TsP///////////////////////////73bv/9vsnT/c7R4/3O0eP9ztHj/c7R4/3KzeP9fl3j/W5N46WedgRL///8A////AGWcfxNbk3jsX5h4/3O0eP9ztHj/c7R4/3O0eP9xs3b/0ebT///////////////////////////////////////////////////////o8uj/drV6/3K0d/9ztHj/c7R4/3O0eP9ztHj/crN3/3+7hP+Gvor/b7J0/2+ydP9ytHf/cLN2/6fQqv/n8uf//////+v07P+v1LL/c7R3/3Kzd/9ztHj/c7R4/3O0eP9ztHj/crR4/1+YeP9bk3jsZZx/E////wD///8AZZt/E1uSeOxfmHj/c7R4/3O0eP9ztHj/crR3/3O0ef/e7d////////////////////////////////////////////////////////X69v97uH//crN3/3O0eP9ztHj/c7R4/3O0eP9ytHf/dbV6/8LexP/S59T/lMaY/2+zdf9ws3X/brFz/3u4f//r9Ov/hL2J/2ywcv9ytHf/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/X5h4/1uSeOxlm38T////AP///wBjmX8TWpJ47F+YeP9zs3j/c7R4/3O0eP9ztHf/c7R5/93t3///////////////////////////////////////////////////////9fr2/3u4f/9ys3f/c7R4/3O0eP9ztHj/c7R4/3O0eP9ys3f/c7R4/9jq2v//////0ObR/4O8iP9tsXL/ebd9/+Tw5f+Au4T/cbN2/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9gmHj/W5J47GWZfxP///8A////AGWXfxNbkXjsYJl4/3O0eP9ztHj/c7R4/3O0eP9vsnT/x+HJ///////////////////////////////////////////////////////g7uH/dLR5/3K0d/9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9wsnX/gruG//H38f//////8ffw/5PFlv9usnX/h76L/3W1ev9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/2CZeP9akXjsY5l/E////wD///8AY5d/E1qReOxgmXj/c7R4/3O0eP9ztHj/c7R4/26xc/+byp///////////////////////////////////////////////////////67Usf9tsXL/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ssHH/uNm7////////////6vTr/366g/9vsnT/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/YJl4/1qSeOxjmX8T////AP///wBjmX8TWpJ47F+YeP9ztHj/c7R4/3O0eP9ztHj/c7R4/3Gzdv/O5dD////////////////////////////////////////////d7d7/d7Z8/3Kzd/9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/2+xdP+RxJT//f79////////////q9Ku/2ywcf9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9gmHj/W5J47GWZfxP///8A////AGWbfxNbknjsYJh4/3O0eP9ztHj/c7R4/3O0eP9ztHj/cbN2/3m3fv/S5tP/////////////////////////////////3Ozd/4C7hP9vsnX/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9wsnb/aa9v/6nRrP////////////////+8277/bLFy/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/1+YeP9bknjsZZt/E////wD///8AZZx/E1uTeOxfmHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/cbN2/3Gzdv+gzKP/z+XR//r8+v/+/v7/1ejW/6bPqf90tXn/cLJ1/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/2+ydf9ssHH/cbN2/4S9iP+32br/9/v4/////////////////7jZu/9rsHH/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ytHj/X5h4/1uSeOxlm38T////AP///wBnm4ESW5J46l+XeP9ytHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/crR3/22xcv9usXP/1unX/+v17P9ztHn/bLBy/3Kzd/9ztHj/c7R4/3O0eP9ztHj/b7J0/22wcv90tXn/jcKR/7PWtf/Z69v/+fz5///////////////////////9/v3/ksWX/2+ydP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3KzeP9fl3j/W5N46WecfxL///8A////AGqegBBck3jiXpZ4/3KzeP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3Gzdv/T6NX/6vTr/3S1ev9ytHf/c7R4/3O0eP9wsnX/bLFy/3O1eP+Pw5P/u9q+/+Xx5v/8/fz//////////////////////////////////////77cwP9vsnT/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/crN4/16WeP9ck3jhap6CEP///wD///8AbaSADVyUeNldlXj/crN4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/cbN2/9To1v/q9Ov/dbV6/3Gzdv9tsXL/crN3/4rAjv+117j/4u/j//z9/P////////////////////////////////////////////X69f+z1rX/cbN3/3Kzd/9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ys3j/XZV4/1yTeNdrooQN////AP///wBypoUKXJN4zVyTeP9ysnj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ytHf/j8OU/5XGmf9usXP/ebd+/6rSrf/d7d7/+/z7/////////////////////////////////////////////////+v06/+02Lf/gbyG/22xc/9ytHf/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3KyeP9ck3j/XJN4zHKmhQr///8A////AH+wjgZck3jAXJN4/3GxeP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9usnT/aa9v/5/Mo//r9Ov//////////////////////////////////////////////////v79/93t3/+jzab/d7d8/22wcv9xs3b/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/cbF4/1yTeP9bk3i/fbCOBv///wD///8A////AVuSeKxck3j/cLB4/3O1eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/crN3/3Cydf+117j//f79/////////////////////////////////////////////f79/9bp2P+ayZ3/crR3/22xcv9ytHf/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O1eP9wr3j/XJN4/1uSeKv///8B////AP///wD///8BWpJ4mFuSeP9urXj/dLV4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9usXP/tti4/////////////////////////////////////////////////+Hv4v+YyJz/cLJ1/26xc/9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/dLV4/26teP9bknj/W5J4l////wH///8A////AP///wFckniHW5J4/22reP90tXj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/bbFy/6LNpf/+//7////////////////////////////////////////////Y6tn/d7Z7/22xcv9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP90tXj/bat4/1uSeP9ckniG////Af///wD///8A////AVyTeX9akXj/a6l4/3S1eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3Czdf+Au4X/7vbv////////////////////////////////////////////9vr2/4O9iP9vsnT/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3S1eP9rqXj/WpF4/1yTeX////8B////AP///wD///8BXZR6fFqReP9ppnj/dLZ4/3O0eP9ztHj/c7R4/3O0eP9ztHj/b7J0/8Tfxv/////////////////////////////////////////////////H4cn/bbFy/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/dLZ4/2mmeP9akXj/XpR5e////wH///8A////AP///wFfl3pmWpF4/2ekeP90tnj/c7R4/3O0eP9ztHj/c7R4/3K0d/93tnz/7fXu//7//v/8/vz//P78//z+/P/8/vz//P78//z+/P/8/vz//f79/5/Mov9tsXL/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP90tnj/Z6N4/1qQeP9flnll////Af///wD///8A////AV+VeEdakHj9ZaB4/3S1eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3Kzd/+Hv4z/k8aX/5LFlv+SxZb/ksWW/5LFlv+SxZb/ksWW/5LFl/+Ow5P/dLV5/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3S2eP9loHj/WpB4/F6VeUb///8B////AP///wD///8BXpR7KlqQePVjnXj/dLV4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3Czdf9vsnT/b7J0/2+ydP9vsnT/b7J0/2+ydP9vsnT/b7J0/3Cydf9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7V4/2OdeP9akHj1XZR6Kf///wH///8A////AP///wFjmH0VW5F472GaeP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/YJp4/1uReO9lmH8V////Af///wD///8A////AW6ihAtck3jUXJR4/3CweP90tXj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/dLV4/3CweP9clHj/XJN402+jhQr///8B////AP///wD///8B////AV2UeXJakXj/YZt4/3GweP9ztHj/dLV4/3S2eP90tnj/dLZ4/3S1eP90tXj/c7V4/3O1eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztXj/dLV4/3S1eP90tXj/dLZ4/3S2eP90tnj/dLV4/3O0eP9wsHj/YZp4/1qReP9dlHlx////Af///wH///8A////AP///wH///8BdaaJB1uTeK9akXj/XJR4/2CaeP9jnXj/ZaB4/2ejeP9ppnj/a6l4/22reP9urXj/cK94/3GxeP9ysnj/crN4/3KzeP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ztHj/c7R4/3O0eP9ys3j/crN4/3KzeP9ysnj/cLF4/3CveP9urXj/bat4/2upeP9ppnj/Z6N4/2WgeP9jnXj/YJp4/1yUeP9akXj/W5N4rnekiQf///8B////Af///wD///8A////Af///wH///8BaqCEC1yUeXJck3jVW5J48VqQePVakHj9WpB4/1qReP9akXj/W5J4/1uSeP9ck3j/XJN4/1yTeP9dlHj/XZZ4/1+XeP9fl3j/X5h4/1+YeP9gmXj/YJl4/1+YeP9fmHj/X5d4/1+XeP9dlnj/XZR4/1yTeP9ck3j/XJJ4/1uSeP9bknj/WpF4/1qReP9akHj/WpB4/VqQePVbknjxXJN41V2UeXJsoIQL////Af///wH///8B////AP///wD///8B////Af///wH///8B////AW+jhwpjmH0WXpV7Kl+VeEdflnpmXpR5e1yTeX9ckXiGW5J4l1uSeKtck3i/XJN4zFyTeNhbk3jhW5J46VuSeOtbknjsW5J47FqReOxakXjsW5J47FuSeOxbknjrW5J46VuTeOFck3jYXJN4zFyTeL9bknirW5J4l1ySeIZck3l/XpR5e16WeWZflXhHXpV7KmOYfRZwpYYK////Af///wH///8B////Af///wH///8A////AP///wH///8B////Af///wH///8B////Af///wH///8B////Af///wH///8B////Af///wH///8BveayAoKwjQZzqIYKbaGDDWifghBnnH8SZ5x+E2WagBNlmX8TZZh/E2WYfxNlmX8TZZqAE2ecfhNnnH8SaJ+CEG2hgw1zqIYKgrCNBr3msgL///8B////Af///wH///8B////Af///wH///8B////Af///wH///8B////Af///wH///8B////Af///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AA==");
    const pixels=new Uint8ClampedArray(raw.length);
    for(let i=0;i<raw.length;i++)pixels[i]=raw.charCodeAt(i);
    ref.current?.getContext("2d")?.putImageData(new ImageData(pixels,50,50),0,0);
  },[]);
  return <canvas ref={ref} width="50" height="50" aria-hidden="true"/>;
}
function Gallery({back}:{back:()=>void}){
  const container=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=container.current!;
    const tag=document.createElement("archive-drive-assets");
    (tag as any).packUrl=assetUrl;
    el.replaceChildren(tag);
    if(!customElements.get("archive-drive-assets")){
      const script=document.createElement("script");
      script.src="/drive/original/gallery.js";
      script.onerror=()=>{el.textContent="원본 자료를 읽지 못했습니다."};
      document.head.appendChild(script);
      return ()=>script.remove();
    }
  },[]);
  return <div className="drive-gallery"><button onClick={back}>‹ 드라이브로 돌아가기</button><div ref={container}/></div>
}
export default function VirtualDrive({entry="drive"}:{entry?:string}){
  return <PackGate entry={entry}>{manage=><DriveSession manage={manage}/>}</PackGate>
}
function DriveSession({manage}:{manage:()=>void}){
  const [gallery,openGallery]=useState(false);
  const [steps,listSteps]=useState(false);
  const [adaptive,autoZoom]=useState(true);
  const [recent,remember]=useState<Place[]>(()=>{
    try{
      const items:unknown=JSON.parse(localStorage.getItem("drive.recent")||"[]");
      return Array.isArray(items)?items.filter((p):p is Place=>Array.isArray(p)&&typeof p[0]==="string"&&Number.isFinite(p[1])&&Number.isFinite(p[2])).slice(0,8):[];
    }catch{return []}
  });
  function historyList(items:Place[]){
    remember(items);
    try{localStorage.setItem("drive.recent",JSON.stringify(items))}catch{}
  }
  const [courses,setCourses]=useState<Course[]>([]);
  const [network,bind]=useState<Roads>();
  const job=useRef<AbortController|null>(null);
  const [planning,pending]=useState(false);
  const [choices,compare]=useState<{name:string;pts:Point[];detail:string}[]>([]);
  const [assist,setAssist]=useState(true);
  const [extra,setExtra]=useState<"via"|"avoid"|null>(null);
  const [via,waypoint]=useState<Place[]>([]);
  const [zones,setZones]=useState<Zone[]>(()=>{
    try{const v=JSON.parse(localStorage.getItem("drive.zones.v2")||"[]");return Array.isArray(v)?v.filter(z=>Array.isArray(z?.point)&&types.includes(z.kind)&&Number.isFinite(z.radius)&&Number.isFinite(z.fee)).slice(0,16):[]}catch{return []}
  });
  useEffect(()=>{try{localStorage.setItem("drive.zones.v2",JSON.stringify(zones))}catch{}},[zones]);
  
  const [bodyType,setBody]=useState("세단"),[consumption,setConsumption]=useState(18);
  const [allModes,setAllModes]=useState(false);
  const [manual,setManual]=useState(false);
  const [tilt,setTilt]=useState(true);
  const [nearby,setNearby]=useState("");
  const [kind,setKind]=useState("공사"),[radius,setRadius]=useState(200),[avoid,exclude]=useState(true),[fee,setFee]=useState(0);
  const [mode,chooseMode]=useState<Mode>("추천 경로");
  const [style,setStyle]=useState("기본형"),[car,setCar]=useState(palette["빅 블루"]);
  const [electric,ev]=useState(false),[capacity,battery]=useState(75),[initial,soc]=useState(80);
  const [parking,park]=useState(""),[level,floor]=useState("지하 1층"),[slot,bay]=useState("");
  const [day,setDay]=useState(false);
  function silence(){

    nativeVoice()?.postMessage("");window.speechSynthesis?.cancel();
  }
  function announce(text:string){
    silence();
    return speak(guidance(text,style))
  }
  const [favorites,bookmark]=useState<Place[]>(()=>{
    try{const v=JSON.parse(localStorage.getItem("drive.saved")||"[]");return Array.isArray(v)?v.filter(p=>Array.isArray(p)&&typeof p[0]==="string"&&Number.isFinite(p[1])&&Number.isFinite(p[2])).slice(0,20):[]}catch{return []}
  });
  function savePlace(p:Place){
    const next=favorites.some(v=>v[1]===p[1]&&v[2]===p[2])?favorites.filter(v=>v[1]!==p[1]||v[2]!==p[2]):[p,...favorites].slice(0,20);
    bookmark(next);try{localStorage.setItem("drive.saved",JSON.stringify(next))}catch{}
  }
  const [tone,toneChange]=useState("GD100102");
  const [points,setPoints]=useState<(Place|null)[]>([null,null]);
  const [focus,center]=useState<Place|null>(null);
  const [active,field]=useState(0),[query,search]=useState("");
  const [featured,browse]=useState(false);
  const [areas,loadAreas]=useState<Record<string,Area>>({});
  const [pics,images]=useState<Record<string,string>>({});
  const [custom,setCustom]=useState<{pts:Point[];name:string;course?:Course}>();
  const [overview,showAll]=useState(true),[north,setNorth]=useState(false),[zoom,setZoom]=useState(.58);
  const [reverse,flip]=useState(false),[running,play]=useState(false);
  const [chosen,selectPoint]=useState(false);
  const matches=useMemo(()=>network?searchPlaces(network.places,query,points[0]??focus):[],[network,query,points,focus]);
  const [speed,pace]=useState(60),[position,seek]=useState(0);
  const [error,report]=useState("");
  const [voice,enable]=useState(true);
  const spoken=useRef(-1);
  const sound=useRef<HTMLAudioElement|null>(null);
  const [tones,setTones]=useState(true);
  function chime(id:string){
    if(!tones)return;
    sound.current?.pause();
    const wav=new Audio(assetUrl(id+".wav"));
    sound.current=wav;wav.volume=.45;
    void wav.play().catch(()=>report("안내음을 재생하지 못했습니다."));
  }
  useEffect(()=>{
    const ctrl=new AbortController();
    Promise.all(["korea.bin","places.json","original/poi-index.json","original/roads-tier.bin"].map(name=>offlineFile(name,name.endsWith(".bin"),ctrl.signal)))
      .then(async ([data,labels,index,tiers])=>{
        if(ctrl.signal.aborted)return;
        const roads=new Roads(data,labels);
        roads.tier=new Uint8Array(tiers);roads.symbols=index;roads.logos.src=assetUrl("sheet138.png");
        await roads.logos.decode().catch(()=>{});
        if(!ctrl.signal.aborted)bind(roads);
      })
      .catch(()=>{if(!ctrl.signal.aborted)report("기기에 저장된 국내 도로 자료를 읽지 못했습니다.")});
    window.speechSynthesis?.getVoices();
    return ()=>{ctrl.abort();job.current?.abort();sound.current?.pause();silence()};
  },[]);
  useEffect(()=>{
    if(!featured||courses.length)return;
    Promise.all([offlineFile("drive-courses.json"),offlineFile("roads.json"),offlineFile("scenes.json")])
      .then(([m,a,p])=>{setCourses(m as Course[]);loadAreas(a);images(p)})
      .catch(()=>report("추천 코스 자료를 열지 못했습니다."));
  },[featured,courses.length]);
  const course=custom?.course;
  const route=useMemo(()=>custom?geometry(reverse?[...custom.pts].reverse():custom.pts):null,[custom,reverse]);
  const total=route?.total??0;
  const cues=route?.cues??[];
  const next=cues.find(c=>c.d>position);
  const prior=useMemo(()=>route?.cues.filter(c=>c.d<=position).at(-1),[position,route]);
  const gap=Math.min(next?next.d-position:Infinity,prior?(position-prior.d)*2:Infinity);
  const warnings=useMemo(()=>route?events(route,zones):[],[route,zones]);
  const upcoming=warnings.find(e=>e.end>=position);
  const approaching=upcoming&&upcoming.d-position<350?upcoming:undefined;
  const controlled=approaching&&["정체","공사","사고","결빙","어린이 보호구역","과속방지턱","안개"].includes(approaching.zone.kind);
  const cap=controlled?Math.max(20,Math.round(Math.sqrt(400+Math.max(0,approaching!.d-position)*40))):speed;
  const velocity=assist&&!manual?Math.min(speed,cap,Math.round(Math.sqrt(32**2+gap*52))):speed;
  const lastZone=useRef<unknown>(null);
  const {energy,emptyAt}=useMemo(()=>{
    const rate=consumption/100000;
    let end=initial*capacity/100/rate,current=end;
    for(const e of warnings){
      if(e.zone.kind!=="충전소"||e.d>end)continue;
      end=e.d+capacity/rate;
      if(position>=e.d)current=end;
    }
    return {energy:Math.max(0,(current-position)*rate),emptyAt:end};
  },[position,warnings,initial,capacity,consumption]);
  useEffect(()=>{
    if(electric&&running&&position>=emptyAt&&emptyAt<total){
      play(false);report("배터리가 소진되었습니다. 충전소를 경유하거나 출발 충전량을 높이세요.");
    }
  },[electric,running,position,emptyAt,total]);
  useEffect(()=>{
    if(running&&approaching&&lastZone.current!==approaching){
      lastZone.current=approaching;
      chime("GD100103");
      if(voice){
        const z=approaching.zone;
        announce("전방 "+z.kind+" 구간입니다."+(z.limit?" 제한 속도 시속 "+z.limit+"킬로미터입니다.":""));
      }
    }
  },[running,approaching,voice]);
  const paceRef=useRef(velocity);
  paceRef.current=velocity;
  useEffect(()=>{
    if(!running)return;
    let last=performance.now();
    const timer=setInterval(()=>{
      const now=performance.now(),delta=(now-last)*paceRef.current/3600;
      last=now;seek(p=>Math.min(p+delta,total,electric?emptyAt:Infinity));
    },100);
    return ()=>clearInterval(timer);
  },[running,speed,total,electric,emptyAt]);
  useEffect(()=>{
    if(!running)return;
    if(position>=total){play(false);chime("GD100006");if(voice)announce("목적지에 도착했습니다.");return}
    if(next&&next.d-position<=Math.max(65,speed*1.6)&&spoken.current!==next.d){
      spoken.current=next.d;chime(tone);if(voice)announce("약 "+Math.max(10,Math.round((next.d-position)/10)*10)+"미터 앞, "+next.text)
    }
  },[running,position,next,total,speed,voice]);
  function stop(){setNearby("");lastZone.current=null;park("");listSteps(false);play(false);seek(0);report("");spoken.current=-1;silence()}
  function select(p:Place){
    job.current?.abort();pending(false);
    if(extra){
      if(extra==="via")waypoint(old=>[...old,p].slice(0,4));
      else setZones(old=>[...old,{point:p,kind,radius,avoid,fee,limit:kind==="어린이 보호구역"?30:0}].slice(0,16));
      setExtra(null);center(p);search("");report("");return
    }
    setPoints(points.map((v,i)=>i===active?p:v));search("");center(p);report("");selectPoint(true);
    if(!points[1-active]){field(1-active);selectPoint(false)}
  }
  async function plan(){
    const [a,b]=points;if(!a||!b||!network)return;
    stop();
    job.current?.abort();
    const task=new AbortController();job.current=task;pending(true);
    try{
      const result:typeof choices=[];
      const modes:Mode[]=allModes?[mode,...profiles.filter(v=>v!==mode)]:[mode,mode==="최단 거리"?"추천 경로":"최단 거리"];
      for(const profile of modes){
        const pts:Point[]=[];
        const stops=[a,...via,b];
        try{
          for(let i=1;i<stops.length;i++){
            const part=await network.plan(stops[i-1],stops[i],profile,task.signal,zones);
            if(task.signal.aborted)return;
            for(let j=i===1?0:1;j<part.length;j++)pts.push(part[j]);
          }
        }catch(err){if(task.signal.aborted)return;if(result.length)continue;throw err}
        const g=geometry(pts);
        const encountered=events(g,zones);const costs=encountered.reduce((sum,e)=>sum+e.zone.fee,0);
        const delay=encountered.reduce((sum,e)=>sum+Math.max(0,(e.end-e.d)*.06*(1/(e.zone.limit||(["사고","정체","공사"].includes(e.zone.kind)?20:speed))-1/speed)),0);
        const time=Math.ceil(g.total*.06/speed+g.cues.length*.035+delay);
        let range=capacity*initial*1000/consumption;
        for(const e of encountered)if(e.zone.kind==="충전소"&&e.d<=range)range=e.d+capacity*100000/consumption;
        result.push({name:profile,pts,detail:distance(g.total)+" · "+time+"분 · 회전 "+g.cues.length+"회 · "+costs.toLocaleString()+"원 · 지연 "+Math.ceil(delay)+"분"+(electric?(range<g.total?" · 충전 필요":" · 도달 가능"):"")});
      }
      historyList([b,a,...recent].filter((p,i,arr)=>arr.findIndex(q=>q[1]===p[1]&&q[2]===p[2])===i).slice(0,8));
      compare(result);flip(false);showAll(true);setCustom({pts:result[0].pts,name:[a[0],...via.map(v=>v[0]),b[0]].filter(Boolean).join(" → ")});
    }catch(e){if(!task.signal.aborted)report(e instanceof Error?e.message:"경로를 계산하지 못했습니다.")}
    finally{if(job.current===task)pending(false)}
  }
  function locationAt(d:number):Place|null{
    if(!route)return null;
    const i=route.path.findIndex(q=>q.d>=d);
    const b=route.path[i<0?route.path.length-1:i],a=i>0?route.path[i-1]:b;
    const t=Math.max(0,Math.min(1,(d-a.d)/Math.max(.001,b.d-a.d)));
    return ["현재 위치",route.originX+(a.x+(b.x-a.x)*t)/route.unit,route.originY+(a.y+(b.y-a.y)*t)/route.unit];
  }
  function redirect(place?:Place){
    const here=locationAt(position),end=locationAt(total);
    if(!here||!end)return;
    if(electric)soc(Math.max(0,Math.floor(energy/capacity*100)));
    stop();waypoint([]);setExtra(null);setPoints([here,place??["기존 목적지",end[1],end[2]]]);
    browse(false);search("");center(here);field(1);setCustom(undefined);
  }
  function toggle(){
    if(running){play(false);silence();return}
    if(position>=total){seek(0);spoken.current=-1}
    showAll(false);chime("GD100201");play(true);
    if((position===0||position>=total)&&voice&&!announce("경로 안내를 시작하겠습니다."))report("기기 한국어 음성이 없어 화면으로 안내합니다.");
  }
  const remain=Math.max(0,total-position),eta=new Date(Date.now()+remain*3600/speed);
  const distance=(d:number)=>d>=1000?(d/1000).toFixed(1)+" km":Math.round(d)+" m";
  const turn=cues.find(c=>c.d>position),later=cues.find(c=>c.d>(turn?.d??Infinity));
  if(gallery)return <Gallery back={()=>openGallery(false)}/>;
  if(!network)return <div className="nav-wait"><button onClick={manage}>지도 팩 다시 선택</button><button onClick={()=>openGallery(true)}>내비 원본 자료실</button>{error||"국내 도로 지도를 불러오는 중…"}</div>;
  if(!custom||!route)return <div className={"nav-setup"+(day?" day-map":"")}>
    <div className="nav-panel"><button onClick={manage}>오프라인 지도 관리</button>
      <button className="original-entry" onClick={()=>openGallery(true)}>G90 ccIC　·　내비 원본 자료실　›</button>
      <button className="park-find" onClick={()=>{try{const p=JSON.parse(localStorage.getItem("drive.park")||"null");if(!p){report("저장한 주차 위치가 없습니다.");return}const point=searchPlaces(network.places,p.parking)[0];if(point){browse(false);select([p.level+" "+p.slot+" · "+(p.saved||""),point[1],point[2]])}}catch{report("주차 위치를 읽지 못했습니다.")}}}>저장한 주차 위치</button>
      <div className="nav-tabs view-switch" role="group" aria-label="경로 탐색 방식"><button aria-pressed={!featured} onClick={()=>{browse(false);search("")}}>경로 찾기</button>
        <button aria-pressed={featured} onClick={()=>{job.current?.abort();pending(false);browse(true);search("")}}><CourseSymbol/>추천 코스</button></div>
      {!featured&&<>
        {points.map((p,i)=><button key={i} className="nav-place" aria-pressed={!extra&&active===i} onClick={()=>{setExtra(null);field(i);search("");selectPoint(false);if(p)center(p)}}>
          <b>{i?"도착":"출발"}</b> {p?.[0]||"위치를 선택하세요"}</button>)}
        <button className="nav-swap" disabled={planning} onClick={()=>{setPoints([...points].reverse());waypoint([...via].reverse());field(1-active)}}>⇅ 출발지와 목적지 바꾸기</button>
        <select className="route-style" aria-label="탐색 방식" value={mode} disabled={planning} onChange={e=>chooseMode(e.target.value as Mode)}>{profiles.map(name=><option key={name}>{name}</option>)}</select>
        <details className="nav-routing">
          <summary>경유지 {via.length}/4 · 구역 {zones.length}/16 · 차량과 음성</summary>
          <p>간선은 축소 지도 도로와의 근접도로 추정합니다. 통행료·교통·회피는 아래에 직접 지정한 모의 구역만 반영합니다.</p>
          {via.map((v,i)=><button key={i} disabled={planning} onClick={()=>waypoint(via.filter((_,j)=>i!==j))}>{i+1} · {v[0]} ×</button>)}
          <button disabled={planning||via.length>=4} aria-pressed={extra==="via"} onClick={()=>{setExtra(extra==="via"?null:"via");search("")}}>＋ 경유지</button>
          <label>경로 편집 구역 <select value={kind} onChange={e=>{setKind(e.target.value);exclude(types.slice(0,12).includes(e.target.value));setFee(0)}}>{types.map(k=><option key={k}>{k}</option>)}</select></label>
          <label>반경 <select value={radius} onChange={e=>setRadius(+e.target.value)}>{[80,200,500,1000,2000].map(v=><option key={v} value={v}>{v} m</option>)}</select></label>
          <label>진입 비용 (원) <input type="number" min="0" max="100000" value={fee} onChange={e=>setFee(Math.min(100000,Math.max(0,+e.target.value)))}/></label>
          <label><input type="checkbox" checked={avoid} onChange={e=>exclude(e.target.checked)}/> 경로에서 제외</label>
          <button disabled={planning||zones.length>=16} aria-pressed={extra==="avoid"} onClick={()=>{setExtra(extra==="avoid"?null:"avoid");search("")}}>지도에서 구역 지정</button>
          {zones.map((z,i)=><button key={i} disabled={planning} onClick={()=>setZones(zones.filter((_,j)=>i!==j))}>{z.kind} · {z.radius}m · {z.avoid?"회피":"안내"} ×</button>)}
          <label><input type="checkbox" checked={allModes} onChange={e=>setAllModes(e.target.checked)}/> 모든 경로 방식 비교 (탐색 시간 증가)</label>
          <label>차량 <select value={bodyType} onChange={e=>setBody(e.target.value)}>{["세단","SUV","화살표"].map(t=><option key={t}>{t}</option>)}</select></label>
          <label>차량 색상 <select value={car} onChange={e=>setCar(e.target.value)}>{Object.entries(palette).map(([name,color])=><option key={name} value={color}>{name}</option>)}</select></label>
          <label><input type="checkbox" checked={day} onChange={e=>setDay(e.target.checked)}/> 밝은 지도</label>
          <label><input type="checkbox" checked={electric} onChange={e=>ev(e.target.checked)}/> 모의 전기차</label>
          {electric&&<><label>소비 전력 {consumption} kWh/100km<input type="range" min="10" max="35" value={consumption} onChange={e=>setConsumption(+e.target.value)}/></label><label>용량 {capacity} kWh<input type="range" min="25" max="130" value={capacity} onChange={e=>battery(+e.target.value)}/></label>
            <label>출발 충전량 {initial}%<input type="range" min="5" max="100" value={initial} onChange={e=>soc(+e.target.value)}/></label>
            <p>100km당 18kWh를 쓰며 설정한 모의 충전소에 진입하면 완충합니다.</p></>}
          <label>한국어 기기 음성 <select value={style} onChange={e=>{silence();setStyle(e.target.value)}}>{["기본형","친근형","정중형"].map(t=><option key={t}>{t}</option>)}</select></label>
          <label>커브 안내음 <select value={tone} onChange={e=>{toneChange(e.target.value);chime(e.target.value)}}>
            {["001","002","003","006","010","011","015","016","101","102","103","104","201","202","203","204"].map(k=><option key={k} value={"GD100"+k}>{k}</option>)}
          </select></label>
        </details>
        {extra&&<strong>{extra==="via"?"경유지":"모의 구역 중심"} 선택 중</strong>}
        <small>지도 범위 · 국내 중북부·남부·제주 일부</small>
      </>}
      {!featured&&<div className="poi-chips">
        {focus&&<button onClick={()=>savePlace(focus)}>★ {favorites.some(v=>v[1]===focus[1]&&v[2]===focus[2])?"해제":"저장"}</button>}
        {favorites.map((v,i)=><button key={"f"+i} onClick={()=>select(v)}>★ {v[0]}</button>)}{["주차장","주유소","카페","편의점","휴게소","병원","패스트푸드","은행","충전소","졸음쉼터","약국","공항","대피소","소방서","경찰서","공원","숙박","맛집"].map(label=><button key={label} aria-pressed={query===label} onClick={()=>search(label)}>{label}</button>)}</div>}
      <input type="search" aria-label={featured?"코스 검색":extra?(extra==="via"?"경유지 검색":"회피 구역 검색"):(active?"목적지 검색":"출발지 검색")} onKeyDown={e=>{if(e.key==="Escape"&&query){e.preventDefault();search("")}}} value={query} onChange={e=>search(e.target.value)} placeholder={featured?"코스명 · 지역 검색":extra?(extra==="via"?"경유지 선택":"회피 구역 선택"):(active?"목적지":"출발지")+" 검색 · 장소 이름 또는 위도, 경도"}/>
      {error&&<p role="alert">{error}</p>}
      <div className="nav-results">
        {featured?courses.filter(c=>(c.region+c.name+c.tags+c.info).includes(query.trim())).map(c=>
          <button key={c.id} onClick={()=>{stop();showAll(true);flip(false);setCustom({name:c.name,pts:decode(c.points),course:c})}}>
            {pics[areas[c.id]?.group]&&<img loading="lazy" alt="" src={"data:image/webp;base64,"+pics[areas[c.id].group]}/>}
            <div>{c.name}<small>{c.tags}</small><small>{c.credit}</small></div></button>):
          query?matches.length?matches.map((p,i)=><button key={i} onClick={()=>select(p)}><div>{p[0]}<small>{p[4]&&p[4]+" · "}{points[0]&&distance(Math.hypot(p[1]-points[0][1],p[2]-points[0][2])*1.89)+" 직선 · "}{degrees(p[1],p[2]).map(v=>v.toFixed(5)).join(", ")}</small></div></button>):<p>일치하는 지명이 없습니다. 지도를 확대해 위치를 선택하세요.</p>:
            recent.length?<><div className="recent-title">최근 장소<button onClick={()=>historyList([])}>지우기</button></div>
              {recent.map(p=><button key={p[1]+":"+p[2]} onClick={()=>select(p)}>{p[0]}</button>)}</>:
            <p>{chosen&&points.every(Boolean)?"경로를 검색하거나 위치를 다시 선택하세요.":"지도에서 원하는 지점을 클릭해도 됩니다. 휠로 확대하고 드래그로 이동하세요."}</p>}
      </div>
      {!featured&&<button className="nav-primary" disabled={!points.every(Boolean)||planning||!!extra} onClick={plan}>{planning?"도로 경로 비교 중…":"경로 탐색"}</button>}
      <small>오프라인 가상 주행 · 가까운 도로 지점끼리 연결하며 일방통행과 통제 정보는 반영하지 않습니다.</small>
    </div>
    <PickMap network={network} points={[...points,...via]} zones={zones} focus={focus} select={p=>{browse(false);select(p)}}/>
  </div>;
  return <div className={"drive-nav"+(tilt&&!overview?" tilt-drive":"")+(day?" day-map":"")}>
    <DriveMap models={tilt} network={network} color={car} bodyType={bodyType} zones={zones} area={course&&!reverse?areas[course.id]:undefined} route={route} position={position} overview={overview} north={north} zoom={adaptive?0.35+Math.round(6*Math.max(0,1-gap/360))*.12:zoom}
      onSeek={d=>{play(false);seek(d);spoken.current=-1;silence()}}/>
    <div className="nav-maneuver">
      <div><strong>{turn?distance(turn.d-position):distance(remain)}</strong><span>{!remain?"목적지 도착":turn?turn.text.replace(/하세요\.|에 주의하세요\./,""):"목적지 방향"}</span></div>
      {turn?<span aria-label={turn.right?"우측 커브":"좌측 커브"} className={"rg-bend "+(turn.right?"right":"left")}/>:<svg width="66" height="74" viewBox="0 0 60 74" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="7">
        <path d="M30 64V10M12 28L30 10 48 28"/>
      </svg>}
      {later&&turn&&<small>이후 {distance(later.d-turn.d)} · {later.text}</small>}
    </div>
    {overview&&!course&&<div className="nav-options">{choices.map((item,i)=><button key={item.name} aria-pressed={custom.pts===item.pts} onClick={()=>{stop();setCustom({...custom,pts:item.pts})}}><span className={"route-badge badge-"+i}>{item.detail.split(" · ")[0]}</span>{item.name}<small>{item.detail}</small></button>)}</div>}
    {steps&&<aside className="turn-sheet">
      <header>경로 안내<button onClick={()=>listSteps(false)}>닫기</button></header>
      {cues.filter(c=>c.d>position).slice(0,24).map(c=><button key={c.d} onClick={()=>{play(false);seek(Math.max(0,c.d-40));spoken.current=-1;showAll(false);listSteps(false);silence()}}>
        <b>{c.right?"↱":"↰"}</b> {distance(c.d-position)} 앞 · {c.text}
      </button>)}
      <p>목적지까지 {distance(remain)}</p>
    </aside>}
    {approaching&&<div className="zone-info">모의 · {approaching.zone.kind} {approaching.d>position?distance(approaching.d-position):"진입"}</div>}
    {parking&&<aside className="turn-sheet"><header>주차 위치<button onClick={()=>park("")}>닫기</button></header>
      <p>{parking}</p><label>층 <input value={level} onChange={e=>floor(e.target.value)}/></label>
      <label>구역·번호 <input value={slot} onChange={e=>bay(e.target.value)}/></label>
      <button onClick={()=>{try{localStorage.setItem("drive.park",JSON.stringify({level,slot,parking,saved:new Date().toLocaleString("ko-KR")}));park("");report("주차 위치 저장 완료")}catch{report("저장 공간을 사용할 수 없습니다.")}}}>저장</button></aside>}
    <div className="nav-speed">{electric&&<small>{Math.round(energy/capacity*100)}% · {Math.floor(energy*100/consumption)} km</small>}<b>{running?velocity:0}</b>km/h</div>
    {nearby&&<aside className="turn-sheet"><header>주변 {nearby}<button onClick={()=>setNearby("")}>닫기</button></header>
       <p>선택하면 현재 위치를 출발지로 새 경로를 설정합니다.</p>
       {searchPlaces(network.places,nearby,locationAt(position)).map((p,i)=>{
         const here=locationAt(position)!;
         return <button key={i} onClick={()=>redirect(p)}>{p[0]} · 직선 {distance(Math.hypot(p[1]-here[1],p[2]-here[2])*route.unit)}</button>
       })}
       <button onClick={()=>redirect()}>현재 위치에서 목적지 다시 지정</button></aside>}
    <div className="drive-zoom">
      <button onClick={()=>{setTilt(!tilt);showAll(false)}}>{tilt?"평면 지도":"3D 도로"}</button>
      {["충전소","주차장","휴게소"].map(label=><button key={label} onClick={()=>{play(false);silence();listSteps(false);park("");setNearby(label)}}>주변 {label}</button>)}
      <button onClick={()=>redirect()}>경로 변경</button>
      <button onClick={()=>{showAll(false);setNorth(!north)}}>{north?"북쪽 고정":"진행 방향"}</button>
      <button onClick={()=>showAll(!overview)}>{overview?"내 위치":"전체 경로"}</button>
      <button onClick={()=>{showAll(false);autoZoom(false);setZoom(Math.min(2.5,zoom*1.5))}}>＋</button>
      <button onClick={()=>{showAll(false);autoZoom(false);setZoom(Math.max(.05,zoom/1.5))}}>−</button>
      <button aria-pressed={adaptive} onClick={()=>{showAll(false);autoZoom(!adaptive)}}>자동 확대</button>
      <button onClick={()=>setDay(!day)}>{day?"야간":"주간"}</button>
      <button onClick={()=>{play(false);listSteps(false);const p=locationAt(position)!;park(degrees(p[1],p[2]).map(v=>v.toFixed(5)).join(", "))}}>주차 위치</button>
      <button aria-pressed={steps} onClick={()=>listSteps(!steps)}>안내 목록</button>
      <button aria-pressed={voice} onClick={()=>{if(voice)silence();enable(!voice)}}>{voice?"음성 켜짐":"음성 꺼짐"}</button>
      <button aria-pressed={tones} onClick={()=>{if(tones)sound.current?.pause();setTones(!tones)}}>{tones?"안내음 켜짐":"안내음 꺼짐"}</button>
      <button aria-pressed={manual} onClick={()=>setManual(!manual)}>{manual?"자동 감속 복귀":"수동 속도"}</button>
      {manual&&<><button onClick={()=>pace(Math.min(300,speed+10))}>가속 ＋10</button><button onClick={()=>{if(speed<=20)play(false);else pace(speed-10)}}>감속 −10</button></>}
      <button aria-pressed={assist} onClick={()=>setAssist(!assist)}>커브 감속 {assist?"켬":"끔"}</button>
    </div>
    <div className="nav-trip"><input aria-label="경로 진행 위치" type="range" step="any" min="0" max={total} value={position} onChange={e=>{play(false);spoken.current=-1;seek(+e.target.value);silence()}}/>
      <div><button onClick={()=>{stop();setCustom(undefined);search("")}}>‹ 경로 변경</button>
        <div className="nav-name"><b>{custom.name}{course&&reverse?" · 역방향":""}</b><small>{distance(remain)} 남음 · {Math.ceil(remain*.06/speed)}분 · {eta.toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"})} 도착</small></div>
        {course&&<button onClick={()=>{stop();flip(!reverse);showAll(true)}}>방향 전환</button>}
        <select aria-label="주행 속도" value={speed} onChange={e=>pace(+e.target.value)}>{Array.from({length:29},(_,i)=>20+10*i).map(v=><option key={v} value={v}>{v} km/h</option>)}</select>
        <button className="nav-primary" onClick={toggle}>{running?"일시 정지":position>=total?"다시 주행":position?"계속 주행":"안내 시작"}</button>
      </div>
      {error&&<small>{error}</small>}
    </div>
  </div>
}
