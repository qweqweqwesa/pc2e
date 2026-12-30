import {initials,similar,restricted,zoneAt,zoneCost,type Zone,type Mode} from "./navigation";
export type Place=[string,number,number,number?,string?];
const half=8388608;
export const degrees=(x:number,y:number):[number,number]=>[Math.atan(Math.sinh((1-y/half)*Math.PI))*180/Math.PI,(x/half-1)*180];
export function searchPlaces(places:Place[],query:string,near?:Place|null){
  const key=query.replace(/\s/g,"").toLowerCase();
  if(!key)return [];
  const hit=key.split(",").map(Number);
  if(hit.length===2&&hit[0]>32&&hit[0]<40&&hit[1]>123&&hit[1]<133)
    return [[query,(1+hit[1]/180)*half,(1-Math.asinh(Math.tan(hit[0]*Math.PI/180))/Math.PI)*half] as Place];
  const hits:Place[]=[];
  const rank=(p:Place)=>near?(p[1]-near[1])**2+(p[2]-near[2])**2:p[0].length;
  const consonants=/^[ㄱ-ㅎ]+$/.test(key);
  const names=(p:Place)=>p[0].replace(/\s/g,"").toLowerCase();
  const synonym:Record<string,string>={"식당":"맛집","의원":"병원","전기차":"충전소","전기차충전소":"충전소","주차":"주차장","호텔":"숙박","커피":"카페","파킹":"주차장","기름":"주유소","가솔린":"주유소","충전":"충전소","마트":"마트","쉴곳":"휴게소","응급":"병원","숙소":"숙박"};
  const term=synonym[key]||key;
  let matches=places.filter(p=>p[4]===term||names(p).includes(term)||(consonants?initials(p[0]).includes(key):names(p).includes(key)));
  if(!matches.length&&key.length>=3)matches=places.filter(p=>similar(names(p).slice(0,key.length),key)||similar(names(p),key));
  for(const p of matches.sort((a,b)=>Number(names(b)===key)-Number(names(a)===key)||rank(a)-rank(b))){
    if(!hits.some(q=>p[0]===q[0]&&Math.hypot(p[1]-q[1],p[2]-q[2])<180))hits.push(p);
    if(hits.length===16)break;
  }
  return hits;
}
export class Roads {
  tier=new Uint8Array(0);
  private work?:{d:Float64Array;prev:Int32Array;done:Uint8Array};
  readonly logos=new Image();
  symbols:Record<string,number[]>={};
  drawLogo(ctx:CanvasRenderingContext2D,id:number|undefined,x:number,y:number){
    const box=id&&this.symbols[id];
    if(!box||!this.logos.naturalWidth)return;
    const [u,v,w,h]=box;
    ctx.drawImage(this.logos,u,v,w,h,x-12,y-29,24,22);
  }
  readonly xy:Uint32Array;
  readonly offsets:Uint32Array;
  readonly neighbors:Uint32Array;
  private grid=new Map<number,number[]>();
  private areas=new Map<number,Place[]>();
  private summary=new Path2D();
  constructor(bytes:ArrayBuffer,readonly places:Place[]){
    const words=new Uint32Array(bytes),[n,m]=words;
    if(!n||!m||words.length!==2+2*(n+m))throw Error("도로 자료를 읽지 못했습니다.");
    this.xy=words.subarray(2,2+2*n);
    const edge=words.subarray(2+2*n);
    this.offsets=new Uint32Array(n+1);
    for(const v of edge)this.offsets[v+1]++;
    for(let i=1;i<=n;i++)this.offsets[i]+=this.offsets[i-1];
    this.neighbors=new Uint32Array(2*m);
    const cursor=this.offsets.slice();
    for(let i=0;i<edge.length;i++)this.neighbors[cursor[edge[i]]++]=edge[i^1];
    const bin=(x:number,y:number)=>Math.floor(x/1024)*16384+Math.floor(y/1024);
    for(let i=0;i<2*n;i+=2){
      const x=this.xy[i],y=this.xy[i+1],key=bin(x,y);
      if(!this.grid.has(key))this.grid.set(key,[]);
      this.grid.get(key)!.push(i);
      if(i%160===0)this.summary.rect(x,y,340,340);
    }
    for(const p of places){
      const key=bin(p[1],p[2]);
      if(!this.areas.has(key))this.areas.set(key,[]);
      this.areas.get(key)!.push(p);
    }
  }
  local(x:number,y:number,r:number){
    const roads=new Path2D(),labels:Place[]=[];
    if(r>17500)return {roads:this.summary,labels:this.places.filter(p=>/(시|군)$/.test(p[0])&&p[0].length<6),wide:true};
    const step=r>8500?8:r>4200?4:1;
    for(let u=Math.floor((x-r)/1024);u<=Math.floor((x+r)/1024);u++)
      for(let v=Math.floor((y-r)/1024);v<=Math.floor((y+r)/1024);v++){
        const key=u*16384+v;
        const points=this.grid.get(key);
        if(!points)continue;
        labels.push(...(this.areas.get(key)??[]));
        for(let j=0;j<points.length;j+=step){
          const i=points[j],a=i/2;
          for(let k=this.offsets[a];k<this.offsets[a+1];k++){
            const b=this.neighbors[k]*2;
            if(i<b)continue;
            roads.moveTo(this.xy[i],this.xy[i+1]);roads.lineTo(this.xy[b],this.xy[b+1]);
          }
        }
      }
    return {roads,labels,wide:false};
  }
  nearest(x:number,y:number){
    let best=Infinity,id=-1;
    for(let u=Math.floor((x-1600)/1024);u<=Math.floor((x+1600)/1024);u++)
    for(let v=Math.floor((y-1600)/1024);v<=Math.floor((y+1600)/1024);v++)
    for(const i of this.grid.get(u*16384+v)??[]){
      const dx=x-this.xy[i],dy=y-this.xy[i+1],cost=dx*dx+dy*dy;
      if(cost<best){best=cost;id=i/2}
    }
    if(id<0||best>1600**2)throw Error("주변에 연결된 도로가 없습니다. 다른 위치를 선택하세요.");
    return id;
  }
  async plan(a:Place,b:Place,mode:Mode,signal:AbortSignal,zones:Zone[]){
    const start=this.nearest(a[1],a[2]),end=this.nearest(b[1],b[2]);
    if(zones.some(z=>restricted(z,mode)&&[start,end].some(i=>zoneAt(z,this.xy[i*2],this.xy[i*2+1]))))throw Error("출발·도착 또는 경유지가 회피 구역 안에 있습니다.");
    if(start===end)throw Error("두 위치가 같은 도로 지점입니다. 목적지를 변경하세요.");
    const {xy,neighbors,offsets}=this;
    const size=xy.length/2;
    const {d,prev,done}=this.work??(this.work={d:new Float64Array(size),prev:new Int32Array(size),done:new Uint8Array(size)});
    d.fill(Infinity);prev.fill(-1);done.fill(0);
    const heap:number[]=[],keys:number[]=[];
    const bend=mode==="최단 거리"?0:mode==="경제 경로"?55:mode==="빠른 경로"?33:18;
    const weight=mode==="간선 우선"?1.8:mode==="빠른 경로" ? 0.68 :mode==="추천 경로" ? 0.28 :0;
    const dist=(i:number,j:number)=>Math.hypot(xy[i*2]-xy[j*2],xy[i*2+1]-xy[j*2+1]);
    function push(v:number,k:number){
      let i=heap.length;
      while(i>0){const p=(i-1)>>1;if(keys[p]<=k)break;heap[i]=heap[p];keys[i]=keys[p];i=p}
      heap[i]=v;keys[i]=k;
    }
    d[start]=0;push(start,0);
    let visits=0;
    while(heap.length){
      if(++visits%16384===0){
        await new Promise(resolve=>setTimeout(resolve,0));
        if(signal.aborted)throw Error("탐색 취소");
      }
      const node=heap[0],v=heap.pop()!,k=keys.pop()!;
      if(node===end)break;
      if(heap.length){
        let i=0;
        for(;;){
          let child=i*2+1;if(child>=heap.length)break;
          if(child+1<heap.length&&keys[child+1]<keys[child])child++;
          if(keys[child]>=k)break;
          heap[i]=heap[child];keys[i]=keys[child];i=child;
        }
        heap[i]=v;keys[i]=k;
      }
      if(done[node])continue;
      done[node]=1;
      for(let i=offsets[node];i<offsets[node+1];i++){
        const j=neighbors[i],last=prev[node];
        if(done[j])continue;
        const length=dist(node,j);
        let cost=d[node]+length*(1+(this.tier[j]?0:weight));
        if(zones.length)cost+=zoneCost(zones,mode,xy[j*2],xy[j*2+1],xy[node*2],xy[node*2+1],length);
        if(bend&&last>=0){
          const ax=xy[node*2]-xy[last*2],ay=xy[node*2+1]-xy[last*2+1];
          const bx=xy[j*2]-xy[node*2],by=xy[j*2+1]-xy[node*2+1];
          const angle=Math.abs(Math.atan2(ax*by-ay*bx,ax*bx+ay*by));
          cost+=bend*Math.max(0,angle-.37);
        }
        if(cost>=d[j])continue;
        prev[j]=node;d[j]=cost;push(j,cost+dist(j,end));
      }
    }
    if(prev[end]<0)throw Error("두 지점을 잇는 도로가 없습니다. 가까운 다른 지점을 선택하세요.");
    const pts:[number,number][]=[];
    for(let i=end;i!==-1;i=prev[i])pts.push(degrees(xy[i*2],xy[i*2+1]));
    return pts.reverse();
  }
}
