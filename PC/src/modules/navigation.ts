import {packRead} from "./MapPack";
import type {Place} from "./offlineRoads";
export const profiles=["추천 경로","빠른 경로","경제 경로","간선 우선","무료도로 우선","최단 거리"] as const;
export type Mode=typeof profiles[number];
export const types=["고속도로","비넷 도로","페리","시간 제한 도로","유료 도로","터널","카풀 차로","비포장 도로","ETC 전용","하이패스 전용","어린이 보호구역","환경존","사고","공사","정체","통제","안개","결빙","과속방지턱","급경사","낙석","횡단보도","철길 건널목","충전소","주차장"];
export type Zone={point:Place;kind:string;radius:number;avoid:boolean;fee:number;limit:number};
export const restricted=(z:Zone,mode:Mode)=>z.avoid||z.kind==="통제"||(mode==="무료도로 우선"&&(z.fee>0||z.kind==="유료 도로"));
export function zoneAt(z:Zone,x:number,y:number){
  const dx=x-z.point[1],dy=y-z.point[2];return dx*dx+dy*dy<=(z.radius/1.89)**2;
}
// Clip each road segment against the circle, including long edges with both ends outside.
function crossing(z:Zone,x:number,y:number,u:number,v:number){
 const dx=u-x,dy=v-y,rx=x-z.point[1],ry=y-z.point[2];
 const a=dx*dx+dy*dy,b=rx*dx+ry*dy,c=rx*rx+ry*ry-(z.radius/1.89)**2;
 if(!a)return c<=0?[0,1]:null;
 const disc=b*b-a*c;
 if(disc<0)return null;
 const root=Math.sqrt(disc),lo=Math.max(0,(-b-root)/a),hi=Math.min(1,(-b+root)/a);
 return lo<=hi?[lo,hi]:null;
}
export function zoneCost(zones:Zone[],mode:Mode,x:number,y:number,px:number,py:number,length:number){
  let added=0;
  for(const z of zones){
    const span=crossing(z,px,py,x,y);if(!span)continue;
    if(restricted(z,mode))return Infinity;
    if(["사고","공사","정체","결빙","안개"].includes(z.kind))added+=length*(span[1]-span[0])*(mode==="빠른 경로"?6:2);
    if(z.fee&&!zoneAt(z,px,py))added+=z.fee*(mode==="경제 경로"?2:mode==="추천 경로" ? 0.2 : 0);
  }
  return added;
}
export function initials(text:string){
 return Array.from(text,c=>{const n=c.charCodeAt(0)-44032;return n>=0&&n<11172?"ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"[Math.floor(n/588)]:c}).join("");
}
export function similar(word:string,query:string){
 if(query.length<3||Math.abs(word.length-query.length)>1)return false;
 let errors=0,i=0,j=0;
 while(i<word.length&&j<query.length){
  if(word[i]===query[j]){i++;j++;continue}
  if(++errors>1)return false;
  if(word.length>=query.length)i++;
  if(word.length<=query.length)j++;
 }
 return errors+(word.length-i)+(query.length-j)<=1;
}
type PathData={path:{x:number;y:number;d:number}[];unit:number;originX:number;originY:number};
export function events(route:PathData,zones:Zone[]){
 const found:{d:number;end:number;zone:Zone}[]=[];
 for(const z of zones){
  let last:(typeof found)[number]|undefined;
  for(let i=1;i<route.path.length;i++){
   const p=route.path[i-1],q=route.path[i];
   const part=crossing(z,route.originX+p.x/route.unit,route.originY+p.y/route.unit,route.originX+q.x/route.unit,route.originY+q.y/route.unit);
   if(!part){last=undefined;continue}
   const d=p.d+(q.d-p.d)*part[0],end=p.d+(q.d-p.d)*part[1];
   if(last&&d<=last.end+.01)last.end=end;
   else {last={d,end,zone:z};found.push(last)}
  }
 }
 return found.sort((a,b)=>a.d-b.d);
}
export function offlineFile(name:string,binary=false,signal?:AbortSignal):Promise<any>{
 return packRead(name,binary,signal);
}
export const palette={코퍼:"#c9875b",그린:"#319478","빅 블루":"#167be5",실버:"#bccad6",레드:"#ee4655"};
// Extracted Korean GD.vb prompts, indexed by speech style.
const prompts:Record<string,string[]>={"기본형": ["경로 안내를 시작할게요.", "목적지에 도착했습니다. 경로 안내를 종료합니다.", "오른쪽 커브에 주의하세요.", "왼쪽 커브에 주의하세요."], "정중형": ["경로 안내를 시작하겠습니다.", "목적지에 도착하였습니다.", "오른쪽 커브에 주의하세요.", "왼쪽 커브에 주의하세요."], "친근형": ["안내를 시작할게.", "목적지에 도착했어. 안내를 마칠게", "오른쪽 커브에 주의하세요.", "왼쪽 커브에 주의하세요."]};
export function guidance(text:string,tone:string){
 const lines=prompts[tone]??prompts["기본형"];
 return text.replace("경로 안내를 시작하겠습니다.",lines[0]).replace("목적지에 도착했습니다.",lines[1])
  .replace("오른쪽 커브에 주의하세요.",lines[2]).replace("왼쪽 커브에 주의하세요.",lines[3]);
}
