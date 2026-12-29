export interface Breakout {
  x:number; y:number; vx:number; vy:number; paddle:number; bricks:number[];
  score:number; lives:number; level:number; ready:boolean; over:boolean;
}
export function newBreakout():Breakout { return {x:240,y:530,vx:145,vy:-280,paddle:240,bricks:Array(48).fill(1),score:0,lives:3,level:1,ready:true,over:false}; }
export function validBreakout(v:unknown):v is Breakout {
  const s=v as Breakout;
  return !!s && [s.x,s.y,s.vx,s.vy,s.paddle,s.score,s.lives,s.level].every(Number.isFinite)
    && s.x>=7 && s.x<=473 && s.y>=-7 && s.y<=607 && Math.abs(s.vx)<=1000 && Math.abs(s.vy)<=1000
    && s.paddle>=46 && s.paddle<=434 && Number.isSafeInteger(s.score) && s.score>=0
    && Number.isInteger(s.lives) && s.lives>=0 && s.lives<=3 && Number.isInteger(s.level) && s.level>=1 && s.level<=5
    && typeof s.ready==="boolean" && typeof s.over==="boolean" && (s.lives>0 || s.over)
    && Array.isArray(s.bricks) && s.bricks.length===48 && s.bricks.every(n=>n===0 || n===1);
}
export function movePaddle(s:Breakout,x:number):Breakout {
  if(!Number.isFinite(x))return s;
  const paddle=Math.max(46,Math.min(434,x));return {...s,paddle,...(s.ready?{x:paddle}: {})};
}
export function stepBreakout(source:Breakout,elapsed:number):Breakout {
  if(source.over || source.ready || !Number.isFinite(elapsed) || elapsed<=0)return source;
  const s={...source,bricks:[...source.bricks]},time=Math.min(elapsed,.05),steps=Math.ceil(time*240),dt=time/steps;
  for(let n=0;n<steps;n++) {
    const oldX=s.x,oldY=s.y;s.x+=s.vx*dt;s.y+=s.vy*dt;
    if(s.x<7){s.x=7;s.vx=Math.abs(s.vx);}if(s.x>473){s.x=473;s.vx=-Math.abs(s.vx);}if(s.y<7){s.y=7;s.vy=Math.abs(s.vy);}
    if(s.vy>0 && oldY<=548 && s.y>=548 && Math.abs(s.x-s.paddle)<=53) {
      const angle=Math.max(-1,Math.min(1,(s.x-s.paddle)/46))*1.1,speed=320+s.level*20;
      s.y=548;s.vx=Math.sin(angle)*speed;s.vy=-Math.cos(angle)*speed;
    }
    if(s.y>607) {s.lives--;s.over=s.lives===0;s.ready=true;s.x=s.paddle;s.y=530;s.vx=145;s.vy=-280;break;}
    for(let i=0;i<48;i++) {
      if(!s.bricks[i])continue;
      const x=5+(i%8)*60,y=45+Math.floor(i/8)*26;
      const dx=s.x-Math.max(x,Math.min(x+50,s.x)),dy=s.y-Math.max(y,Math.min(y+18,s.y));
      if(dx*dx+dy*dy>49)continue;
      s.bricks[i]=0;s.score+=10;
      if(oldY<=y-7){s.y=y-7;s.vy=-Math.abs(s.vy);}else if(oldY>=y+25){s.y=y+25;s.vy=Math.abs(s.vy);}
      else if(oldX<x){s.x=x-7;s.vx=-Math.abs(s.vx);}else{s.x=x+57;s.vx=Math.abs(s.vx);}
      if(s.bricks.every(v=>v===0)) {s.score+=200*s.level;if(s.level===5)s.over=true;else{s.level++;s.bricks=Array<number>(48).fill(1);s.ready=true;s.x=s.paddle;s.y=530;s.vx=145;s.vy=-280;} }
      break;
    }
    if(s.ready || s.over)break;
  }
  return s;
}
