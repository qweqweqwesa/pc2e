export interface LyricLine { id:number; time:number|null; text:string }
export function parseLyrics(source:string):LyricLine[]{
  const timed:{time:number;text:string;order:number}[]=[],plain:string[]=[];
  let offset=0;
  for(let raw of source.slice(0,200000).split(/\r\n|\r|\n/).slice(0,10000)){
    raw=raw.trim();const adjustment=/^\[offset:([+-]?\d+)\]$/i.exec(raw);
    if(adjustment){offset=Math.max(-3600,Math.min(3600,Number(adjustment[1])/1000));continue;}
    const times:number[]=[];
    for(;;){const match=/^\[(\d{1,5}):([0-5]?\d(?:\.\d{1,3})?)\]/.exec(raw);if(!match)break;times.push(Number(match[1])*60+Number(match[2]));raw=raw.slice(match[0].length).trim();}
    if(times.length)for(const time of times)timed.push({time,text:raw,order:timed.length});
    else if(!/^\[(ar|ti|al|by|length|re|ve):/i.test(raw))plain.push(raw);
  }
  if(timed.length)return timed.sort((a,b)=>a.time-b.time||a.order-b.order).map((line,id)=>({id,time:Math.max(0,line.time+offset),text:line.text}));
  return plain.some(line=>line.trim())?plain.map((text,id)=>({id,time:null,text})):[];
}
export function activeLyric(lines:LyricLine[],position:number):number|null{
  if(!Number.isFinite(position)||lines[0]?.time==null)return null;
  let low=0,high=lines.length;
  while(low<high){const middle=(low+high)>>>1;if((lines[middle].time??Infinity)<=position)low=middle+1;else high=middle;}
  return low?lines[low-1].id:null;
}
export async function readLyricFile(file:File):Promise<string>{
  if(file.size>1000000)throw Error("가사 파일은 1MB 이하로 선택하세요.");
  const bytes=new Uint8Array(await file.arrayBuffer());
  const encoding=bytes[0]===255&&bytes[1]===254?"utf-16le":bytes[0]===254&&bytes[1]===255?"utf-16be":"utf-8";
  const text=new TextDecoder(encoding,{fatal:true}).decode(bytes);
  if(text.length>200000)throw Error("가사는 200,000자까지 입력하세요.");
  return text;
}
