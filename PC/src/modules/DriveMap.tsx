import {LinkAttributes} from "./LinkAttributes";
import {RoadModels} from "./mesh";
import type {Zone} from "./navigation";
import {useEffect,useMemo,useRef,useState} from "react";
import {Roads,degrees,type Place} from "./offlineRoads";
export type Area={group:number;roads:number[][];labels:{x:number;y:number;name:string}[]};
type Node={x:number;y:number;d:number};
type Route={path:Node[];total:number;left:number;right:number;top:number;bottom:number;originX:number;originY:number;unit:number};
function sample(path:Node[],at:number){
  let i=1,j=path.length-1;
  while(i<j){const m=(i+j)>>1;if(path[m].d<at)i=m+1;else j=m}
  const a=path[i-1],b=path[i],t=Math.max(0,Math.min(1,(at-a.d)/Math.max(.001,b.d-a.d)));
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
}
export function DriveMap({route,area,position,overview,north,zoom,onSeek,network,zones,color,bodyType,models}:{
  zones:Zone[];color:string;bodyType:string;models:boolean;
  route:Route;area?:Area;position:number;overview:boolean;north:boolean;zoom:number;onSeek:(d:number)=>void;network:Roads
}){
  const attrs=useMemo(()=>new LinkAttributes(),[]);
  const [loaded,updated]=useState(0);
  const at=sample(route.path,position);
  const tx=Math.floor((route.originX+at.x/route.unit)/1024),ty=Math.floor((route.originY+at.y/route.unit)/1024);
  useEffect(()=>{
    if(overview){attrs.clear();return}
    let active=true;
    void attrs.around(tx,ty).then(ok=>{if(active&&ok)updated(v=>v+1)});
    return ()=>{active=false};
  },[attrs,tx,ty,overview]);
  const mark=Math.floor(position/5)*5;
  const summary=useMemo(()=>{
    if(overview||!loaded)return "";
    const p=sample(route.path,mark),a=sample(route.path,mark-8),b=sample(route.path,mark+8);
    return attrs.match(route.originX+p.x/route.unit,route.originY+p.y/route.unit,b.x-a.x,b.y-a.y,route.unit);
  },[attrs,route,mark,overview,loaded]);
  const roads3D=useMemo(()=>new RoadModels(),[]);
  const [revision,refresh]=useState(0),[modelLabel,setModelLabel]=useState("");
  useEffect(()=>()=>roads3D.close(),[roads3D]);
  const cache=useRef<{route:Route;x:number;y:number;r:number;layer:ReturnType<Roads["local"]>}|null>(null);
  const ref=useRef<HTMLCanvasElement>(null);
  const [size,resize]=useState([0,0]);
  const pick=useRef<(x:number,y:number)=>void>(()=>{});
  const lines=useMemo(()=>{
    const roads=new Path2D(),track=new Path2D();
    for(const l of area?.roads??[]){
      roads.moveTo(l[0],l[1]);
      for(let i=2;i<l.length;i+=2)roads.lineTo(l[i],l[i+1]);
    }
    route.path.forEach(({x,y},i)=>i?track.lineTo(x,y):track.moveTo(x,y));
    return {roads,track};
  },[route,area]);
  useEffect(()=>{
    const observer=new ResizeObserver(([e])=>resize([e.contentRect.width,e.contentRect.height]));
    observer.observe(ref.current!);return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const canvas=ref.current!,g=canvas.getContext("2d");
    const [w,h]=size;if(!g||!w||!h)return;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
      canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
    }
    g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,w,h);
    const {path,left,right,top,bottom,total}=route;
    const car=sample(path,position),tail=sample(path,position-10),head=sample(path,position+24);
    const angle=Math.atan2(head.x-tail.x,tail.y-head.y);
    const rotation=overview||north?0:-angle;
    const ox=overview?(left+right)/2:car.x,oy=overview?(top+bottom)/2:car.y;
    const x0=overview&&w>750?w*.61:w*.5,y0=overview?h*.47:h*.58;
    const scale=overview?Math.min(w*.59/Math.max(1,right-left),h*.48/Math.max(1,bottom-top),2):zoom;
    g.save();g.translate(x0,y0);g.rotate(rotation);g.scale(scale,scale);g.translate(-ox,-oy);
    const matrix=g.getTransform();
    function screen(p:{x:number;y:number}){
      const x=(p.x-ox)*scale,y=(p.y-oy)*scale;
      return [x0+x*Math.cos(rotation)-y*Math.sin(rotation),y0+x*Math.sin(rotation)+y*Math.cos(rotation)];
    }
    pick.current=(x,y)=>{
      const target=new DOMPoint(x*ratio,y*ratio).matrixTransform(matrix.inverse());
      let distance=28/scale,at=-1;
      for(let i=1;i<path.length;i++){
        const a=path[i-1],b=path[i],dx=b.x-a.x,dy=b.y-a.y;
        const f=Math.min(1,Math.max(0,((target.x-a.x)*dx+(target.y-a.y)*dy)/(dx*dx+dy*dy||1)));
        const gap=Math.hypot(target.x-a.x-dx*f,target.y-a.y-dy*f);
        if(gap<distance){at=a.d+(b.d-a.d)*f;distance=gap}
      }
      if(at>=0)onSeek(at);
    };
    g.lineCap="round";g.lineJoin="round";
    function stroke(line:Path2D,color:string,width:number){
      g!.strokeStyle=color;g!.lineWidth=width/scale;g!.stroke(line)
    }
    const mx=route.originX+ox/route.unit,my=route.originY+oy/route.unit;
    const r=Math.ceil(Math.hypot(w,h)/scale/route.unit);
    if(!cache.current||cache.current.route!==route||cache.current.r!==r||
      Math.hypot(cache.current.x-mx,cache.current.y-my)>r*.22)
      cache.current={route,x:mx,y:my,r,layer:network.local(mx,my,r+100)};
    const layer=cache.current.layer;
    g.save();g.scale(route.unit,route.unit);g.translate(-route.originX,-route.originY);
    g.strokeStyle="#48535f";g.lineWidth=(overview?1.4:5)/(scale*route.unit);
    if(layer.wide){g.fillStyle="#354455";g.fill(layer.roads)}else g.stroke(layer.roads);
    if(models&&!overview){
      roads3D.update(mx,my,()=>refresh(v=>v+1),setModelLabel);
      roads3D.draw(g,rotation,route.unit);
    }else roads3D.close();
    g.restore();
    stroke(lines.roads,"#11161a",overview?2.5:9);stroke(lines.roads,"#48535f",overview?1.25:5);
    stroke(lines.track,"#0e1824",overview?8:20);stroke(lines.track,"#9bdfff",overview?5:15);
    stroke(lines.track,"#168ce8",overview?3:11);
    if(position>0){g.setLineDash([position,total+1]);stroke(lines.track,"#7c8896",overview?4:13);g.setLineDash([])}
    g.restore();
    const taken:number[][]=[];
    g.font="600 13px system-ui";g.textAlign="center";g.lineWidth=4;g.strokeStyle="#11161a";g.fillStyle="#d3dbe5";
    for(const [name,u,v,id,category] of layer.labels){
      if(category&&scale<0.15)continue;
      const [x,y]=screen({x:(u-route.originX)*route.unit,y:(v-route.originY)*route.unit});
      if(x<45||x>w-45||y<42||y>h-90||taken.some(([a,b])=>Math.abs(a-x)<110&&Math.abs(b-y)<48))continue;
      taken.push([x,y]);if(scale>.19)network.drawLogo(g,id,x,y);g.strokeText(name,x,y);g.fillText(name,x,y);
    }
    if(!overview){
      g.save();
      g.strokeStyle="#f4fdff";g.lineWidth=2.6;g.lineCap="round";
      const spacing=105/scale;
      for(let d=Math.ceil((position+35/scale)/spacing)*spacing;d<Math.min(total,position+Math.hypot(w,h)/scale);d+=spacing){
        const [a,b]=screen(sample(path,d)),[u,v]=screen(sample(path,d+6/scale));
        g.save();g.translate(a,b);g.rotate(Math.atan2(v-b,u-a));
        g.beginPath();g.moveTo(-4,-4);g.lineTo(2,0);g.lineTo(-4,4);g.stroke();g.restore();
      }
      g.restore();
    }
    for(const z of zones){
      const [zx,zy]=screen({x:(z.point[1]-route.originX)*route.unit,y:(z.point[2]-route.originY)*route.unit});
      g.save();g.fillStyle=z.avoid?"#ee415a55":"#feb64944";g.beginPath();g.arc(zx,zy,Math.max(6,z.radius*scale),0,2*Math.PI);g.fill();
      g.fillStyle="#ffdc83";g.strokeText(z.kind,zx,zy);g.fillText(z.kind,zx,zy);g.restore();
    }
    const end=screen(path[path.length-1]);
    g.fillStyle="#ff805b";g.beginPath();g.arc(end[0],end[1],9,0,Math.PI*2);g.fill();g.stroke();
    const [x,y]=screen(car);g.save();g.translate(x,y);g.rotate(angle+rotation);
    g.shadowColor="#0008";g.shadowBlur=10;g.fillStyle=color;g.strokeStyle="white";g.lineWidth=3;
    if(bodyType!=="화살표"){
      const w=bodyType==="SUV"?13:11;
      g.lineWidth=1.5;g.beginPath();g.roundRect(-w,-22,w*2,44,6);g.fill();g.stroke();
      g.shadowBlur=0;g.fillStyle="#112636";g.beginPath();g.roundRect(-w+2,-14,w*2-4,29,5);g.fill();
      g.fillStyle=color;g.fillRect(-w+3,-6,2*w-6,bodyType==="SUV"?17:13);
      for(const side of [-1,1]){g.fillStyle="white";g.fillRect(side*(w-4)-2,-21,4,3);g.fillStyle="#ff3636";g.fillRect(side*(w-4)-2,18,4,3)}
    }else {const marker=new Path2D("M0 -23 L16 16 L0 10 L-16 16 Z");g.fill(marker);g.stroke(marker)}g.restore();
    if(!overview){
      g.save();g.translate(42,h-169);g.fillStyle="#0f1826ec";g.beginPath();g.arc(0,0,22,0,Math.PI*2);g.fill();
      g.rotate(rotation);g.fillStyle="#ff675d";g.fill(new Path2D("M0 -18L-5 -6H5Z"));
      g.fillStyle="#fff";g.fillText("N",0,8);g.restore();
    }
    const unit=10**Math.floor(Math.log10(110/scale));
    const length=[5,2,1].map(x=>x*unit).find(x=>x*scale<=110)??unit;
    g.fillStyle="#eee";g.textAlign="left";g.fillRect(20,h-114,length*scale,2);
    g.fillText(length>=1000?length/1000+" km":length+" m",20,h-121);
  },[lines,size,route,position,overview,north,zoom,area,onSeek,network,zones,color,bodyType,roads3D,models,revision]);
  return <><canvas ref={ref} aria-label="오프라인 지도 · 경로를 클릭하면 해당 위치로 이동합니다" onClick={e=>pick.current(e.nativeEvent.offsetX,e.nativeEvent.offsetY)}/>{summary&&<div className="road-attrs"><small>도로 전체 · 추정</small><b>{summary}</b></div>}{models&&!overview&&<small className="model-label">{modelLabel}</small>}</>;
}
export function PickMap({network,points,select,focus,zones}:{zones:Zone[];network:Roads;points:(Place|null)[];select:(p:Place)=>void;focus:Place|null}){
  const ref=useRef<HTMLCanvasElement>(null);
  const [center,move]=useState([14335000,6580000]),[scale,setScale]=useState(.0016);
  const [size,resize]=useState([0,0]);
  const drag=useRef<number[]>([]);
  const zoom=(f:number)=>setScale(v=>Math.min(6,Math.max(.001,v*f)));
  useEffect(()=>{if(focus){move([focus[1],focus[2]]);setScale(.72)}},[focus]);
  useEffect(()=>{
    const obs=new ResizeObserver(([e])=>resize([e.contentRect.width,e.contentRect.height]));
    obs.observe(ref.current!);return ()=>obs.disconnect();
  },[]);
  const layer=useMemo(()=>network.local(center[0],center[1],Math.ceil(Math.max(...size)/scale*.65)),[center,size,network,scale]);
  useEffect(()=>{
    const c=ref.current!,g=c.getContext("2d"),[w,h]=size;if(!g||!w||!h)return;
    const ratio=Math.min(2,window.devicePixelRatio);
    c.width=w*ratio;c.height=h*ratio;
    g.scale(ratio,ratio);g.translate(w/2,h/2);g.save();g.scale(scale,scale);g.translate(-center[0],-center[1]);
    if(layer.wide){g.fillStyle="#475763";g.fill(layer.roads)}
    else {g.lineWidth=Math.min(9,Math.max(1,scale*4))/scale;g.strokeStyle="#657380";g.lineCap="round";g.stroke(layer.roads)}
    g.restore();
    g.font="600 13px system-ui";g.textAlign="center";g.strokeStyle="#11161a";g.lineWidth=4;g.fillStyle="#d3dbe5";
    const taken:number[][]=[];
    for(const [name,a,b,id,category] of layer.labels){
      if(category&&scale<0.15)continue;
      const x=(a-center[0])*scale,y=(b-center[1])*scale;
      if(Math.abs(x)>w/2||Math.abs(y)>h/2||taken.some(([u,v])=>Math.abs(u-x)<90&&Math.abs(v-y)<48))continue;
      taken.push([x,y]);if(scale>.19)network.drawLogo(g,id,x,y);g.strokeText(name,x,y);g.fillText(name,x,y);
    }
    zones.forEach(z=>{
      const x=(z.point[1]-center[0])*scale,y=(z.point[2]-center[1])*scale;
      g.fillStyle=z.avoid?"#ff485565":"#f6ab444d";g.beginPath();g.arc(x,y,Math.max(7,z.radius/1.89*scale),0,Math.PI*2);g.fill();
      g.fillStyle="#ffeac0";g.strokeText(z.kind,x,y);g.fillText(z.kind,x,y);
    });
    points.forEach((p,i)=>{if(!p)return;
      const x=(p[1]-center[0])*scale,y=(p[2]-center[1])*scale;
      g.fillStyle=i===0?"#30c5a6":i===1?"#ff8455":"#fbc459";g.beginPath();g.arc(x,y,16,0,Math.PI*2);g.fill();g.fillStyle="#10161b";g.fillText(i>1?String(i-1):i?"도착":"출발",x,y+4);
    });
  },[layer,size,center,scale,points]);
  return <div className="pick-map"><canvas ref={ref} aria-label="지도에서 위치 선택" onWheel={e=>{
    const factor=e.deltaY > 0 ? 0.6 : 1.7;
    const next=Math.min(6,Math.max(.001,scale*factor));
    move(center.map((a,i)=>a+([e.nativeEvent.offsetX,e.nativeEvent.offsetY][i]-size[i]/2)*(1/scale-1/next)));setScale(next)
  }} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current=[e.clientX,e.clientY,...center]}}
    onPointerUp={e=>{
      if(!drag.current.length)return;
      const [u,v,a,b]=drag.current;drag.current=[];
      if(Math.hypot(e.clientX-u,e.clientY-v)>5){move([a-(e.clientX-u)/scale,b-(e.clientY-v)/scale]);return}
      const x=a+(e.nativeEvent.offsetX-size[0]/2)/scale,y=b+(e.nativeEvent.offsetY-size[1]/2)/scale;
      if(scale<.05){move([x,y]);zoom(5);return}
      select([degrees(x,y).map(v=>v.toFixed(5)).join(", "),x,y]);
    }} onPointerCancel={()=>{drag.current=[]}}/>
    <div className="drive-zoom"><button onClick={()=>zoom(2)}>＋</button><button onClick={()=>zoom(.5)}>−</button></div></div>
}
