export function thumbnailSize(raw:string) {
  const value=Number(raw);
  return [120,150,180,210,240].includes(value)?value:180;
}
export function dayStep(key:string) {
  switch(key){
    case "ArrowLeft":return -1;
    case "ArrowRight":return 1;
    case "ArrowUp":return -7;
    case "ArrowDown":return 7;
    default:return 0;
  }
}

type Tile={getBoundingClientRect():Pick<DOMRect,"top"|"left"|"height">};
export function albumFocusIndex(key:string,index:number,tiles:Tile[]){
  if(!tiles[index])return;
  switch(key){
    case "Home":return 0;
    case "End":return tiles.length-1;
    case "ArrowLeft":return Math.max(0,index-1);
    case "ArrowRight":return Math.min(tiles.length-1,index+1);
    case "ArrowUp":case "ArrowDown":break;
    default:return;
  }
  // The expanded album may insert a full-width row between two shelves.
  const origin=tiles[index].getBoundingClientRect();
  const direction=key==="ArrowUp"?-1:1;
  let best=index,dy=Infinity,dx=Infinity;
  tiles.forEach((tile,i)=>{
    const rect=tile.getBoundingClientRect();
    const y=(rect.top-origin.top)*direction,x=Math.abs(rect.left-origin.left);
    if(y<=origin.height/2)return;
    if(y<dy||(y===dy&&x<dx)){best=i;dy=y;dx=x;}
  });
  return best;
}
