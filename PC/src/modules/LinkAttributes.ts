import {offlineFile} from "./navigation";
type Entry=[number,number,number];
type Lookup=Record<string,Entry>;
type Segment={x:number;y:number;data:DataView};
export class LinkAttributes {
 private index?:Promise<Lookup>;
 private blocks=new Map<number,Promise<ArrayBuffer>>();
 private tiles:Segment[]=[];
 private serial=0;
 clear(){this.serial++;this.tiles=[];this.blocks.clear()}
 private read(id:number){
   let p=this.blocks.get(id);
   if(!p){
     p=offlineFile("original/links"+id+".bin",true).then(async (packed:ArrayBuffer)=>{
       const stream=new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
       const col=new Uint8Array(await new Response(stream).arrayBuffer());
       if(col.length%10)throw Error("도로 데이터 형식 오류");
       const n=col.length/10,raw=new Uint8Array(col.length);
       for(let i=0;i<10;i++)for(let j=0;j<n;j++)raw[j*10+i]=col[i*n+j];
       return raw.buffer;
     });
     this.blocks.set(id,p);
     if(this.blocks.size>6)this.blocks.delete(this.blocks.keys().next().value!);
   }
   return p;
 }
 async around(x:number,y:number){
   const job=++this.serial;
   this.tiles=[];
   try{
     const index=await (this.index??=offlineFile("original/links.json") as Promise<Lookup>);
     if(job!==this.serial)return;
     const tasks:Promise<Segment>[]=[];
     for(let u=x-1;u<=x+1;u++)for(let v=y-1;v<=y+1;v++){
       const entry=index[u+"/"+v];if(!entry)continue;
       const [id,offset,len]=entry;
       tasks.push(this.read(id).then(b=>({x:u*1024,y:v*1024,data:new DataView(b,offset,len)})));
     }
     const result=await Promise.all(tasks);
     if(job===this.serial){this.tiles=result;return true}
   }catch{if(job===this.serial){this.index=undefined;this.blocks.clear()}}
   return false;
 }
 match(x:number,y:number,dx:number,dy:number,meters:number){
   const length=Math.hypot(dx,dy);
   if(length<1)return "";
   let best=Infinity,next=Infinity,result="";
   for(const t of this.tiles){
     const X=(x-t.x)*8,Y=(y-t.y)*8,b=t.data;
     if(X< -128||Y< -128||X>8320||Y>8320)continue;
     for(let i=0;i+10<=b.byteLength;i+=10){
       const ax=b.getInt16(i,true),ay=b.getInt16(i+2,true);
       const vx=b.getInt16(i+4,true)-ax,vy=b.getInt16(i+6,true)-ay;
       const l=vx*vx+vy*vy;if(!l)continue;
       const f=Math.max(0,Math.min(1,((X-ax)*vx+(Y-ay)*vy)/l));
       const gap=((X-ax-vx*f)**2+(Y-ay-vy*f)**2)*meters*meters/64;
       if(gap>100)continue;
       const align=Math.abs(vx*dx+vy*dy)/(length*Math.sqrt(l));
       if(align<.94)continue;
       const score=Math.sqrt(gap)+(1-align)*50;
       const lanes=b.getUint8(i+8),speed=b.getUint8(i+9);
       const label=lanes+"차로"+(speed?" · "+speed+" km/h":"");
       if(score<best){
         if(result!==label)next=best;
         best=score;result=label;
       }else if(result!==label)next=Math.min(next,score);
     }
   }
   return best<10&&next-best>2?result:"";
 }
}
