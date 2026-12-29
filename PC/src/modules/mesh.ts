import {offlineFile} from "./navigation";

type Index=Record<string,[string,number,number]>;
type Surface={path:Path2D;color:string;height:number};
type Tile={x:number;y:number;unit:number;parts:Surface[]};
type Draco=any;
let library:Promise<[Draco,Index]>|undefined;
window.addEventListener("archive-pack-change",()=>{library=undefined});
function load(){
 if(!library)library=Promise.all([new Promise<Draco>((resolve,reject)=>{
   const script=document.createElement("script");
   script.src="/drive/original/draco_decoder.js";
   script.onerror=reject;
   script.onload=()=>{try{resolve((window as any).DracoDecoderModule({}))}catch(e){reject(e)}};
   document.head.appendChild(script);
 }),offlineFile("original/meshes.json") as Promise<Index>]);
 return library;
}
function decode(D:Draco,data:ArrayBuffer,at:number,end:number){
 const view=new DataView(data),parts:Surface[]=[];
 while(at+8<=end){
  const n=view.getUint32(at,true),id=view.getUint8(at+4);
  const color="rgb("+Array.from(new Uint8Array(data,at+5,3)).join(",")+")";
  at+=8;
  if(!n||at+n>end)throw Error("도로 모델 크기 오류");
  const decoder=new D.Decoder(),mesh=new D.Mesh(),buf=new D.DecoderBuffer();
  const xyz=new D.DracoFloat32Array(),face=new D.DracoInt32Array();
  try{
   buf.Init(new Int8Array(data,at,n),n);
   const status=decoder.DecodeBufferToMesh(buf,mesh);
   if(!status.ok())throw Error(status.error_msg());
   const attr=decoder.GetAttributeByUniqueId(mesh,id);
   if(!attr?.ptr||attr.num_components()!==3||!decoder.GetAttributeFloatForAllPoints(mesh,attr,xyz))throw Error("도로 모델 좌표 오류");
   const pts=new Float32Array(xyz.size());
   for(let i=0;i<pts.length;i++)pts[i]=xyz.GetValue(i);
   const bins=new Map<number,Path2D>();
   for(let i=0;i<mesh.num_faces();i++){
    decoder.GetFaceFromMesh(mesh,i,face);
    const a=3*face.GetValue(0),b=3*face.GetValue(1),c=3*face.GetValue(2);
    const level=Math.floor((pts[a+2]+pts[b+2]+pts[c+2])/12);
    let path=bins.get(level);
    if(!path){path=new Path2D();bins.set(level,path)}
    path.moveTo(pts[a],pts[a+1]);path.lineTo(pts[b],pts[b+1]);path.lineTo(pts[c],pts[c+1]);path.closePath();
   }
   for(const [level,path] of bins)parts.push({path,color,height:level*4});
  }finally{for(const obj of [xyz,face,buf,mesh,decoder])D.destroy(obj)}
  at+=n;
 }
 return parts.sort((a,b)=>a.height-b.height);
}
export class RoadModels{
 private tiles=new Map<string,Tile>();
 private blocks=new Map<string,ArrayBuffer>();
 private generation=0;
 private key="";
 private ready:Tile[]=[];
 private busy=false;
 private todo:(()=>Promise<void>)|undefined;
 close(){this.generation++;this.key="";this.todo=undefined;this.ready=[];this.tiles.clear();this.blocks.clear()}
 update(mx:number,my:number,redraw:()=>void,label:(s:string)=>void){
  const x=Math.floor(mx/512),y=Math.floor(my/512);
  const key=x+"/"+y;if(this.key===key)return;
  this.key=key;const gen=++this.generation;
  this.ready=[];label("3D 도로 확인 중");
  this.todo=async()=>{
   try{
    const [D,idx]=await load();
    const seen=new Set<string>();
    for(const [dx,dy] of [[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,1],[-1,1],[1,-1]]){
     if(gen!==this.generation)return;
     const u=x+dx,v=y+dy;
     for(const z of [13,15]){
     const size=z===13?2048:512;
     const col=Math.floor(u*512/size),row=Math.floor(v*512/size);
     const k=z+"/"+col+"/"+row;
     const entry=idx[k];if(!entry||seen.has(k))continue;seen.add(k);
     let tile=this.tiles.get(k);
     if(!tile){
      const [part,start,end]=entry;
      let data=this.blocks.get(part);
      if(!data){
       data=await offlineFile("original/"+part+".bin",true) as ArrayBuffer;
       if(gen!==this.generation)return;
       this.blocks.set(part,data);
       if(this.blocks.size>4)this.blocks.delete(this.blocks.keys().next().value!);
      }
      tile={x:col*size,y:(row+1)*size,unit:size/2048,parts:decode(D,data,start,end)};
      this.tiles.set(k,tile);
      if(this.tiles.size>18)this.tiles.delete(this.tiles.keys().next().value!);
     }
     this.ready.push(tile);redraw();
     await new Promise<void>(r=>setTimeout(r,16));
     }
    }
    if(gen===this.generation)label(this.ready.length?"현대 3D 도로 · 주변 "+this.ready.length+"타일":"3D 도로 자료 없음 · 평면 지도");
   }catch{if(gen===this.generation)label("3D 자료 읽기 실패 · 평면 지도")}
  };
  void this.run();
 }
 private async run(){
  if(this.busy)return;
  this.busy=true;
  try{while(this.todo){const job=this.todo;this.todo=undefined;await job()}}finally{this.busy=false}
 }
 draw(g:CanvasRenderingContext2D,rotation:number,meters:number){
  for(const tile of this.ready){
   g.save();g.translate(tile.x,tile.y);g.scale(tile.unit,-tile.unit);
   const base=tile.parts[0]?.height??0;
   for(const p of tile.parts){
    const shift=(p.height-base)*.42/(meters*tile.unit);
    g.save();g.translate(-Math.sin(rotation)*shift,Math.cos(rotation)*shift);
    g.fillStyle=p.color;g.fill(p.path);g.restore();
   }
   g.restore();
  }
 }
}
