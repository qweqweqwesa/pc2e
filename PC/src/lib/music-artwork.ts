/** App thumbnail cache; source audio and embedded artwork are never rewritten. */
export const ARTWORK_MAX_BYTES = 20 * 1024 * 1024;
export const ARTWORK_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif,.jpg,.jpeg,.jfif,.png,.webp,.gif,.bmp,.avif';
export function artworkMime(bytes:Uint8Array):string | null {
  const text=(start:number,end:number)=>String.fromCharCode(...bytes.subarray(start,end));
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
  if(text(0,8)==='\x89PNG\r\n\x1a\n')return 'image/png';
  if(['GIF87a','GIF89a'].includes(text(0,6)))return 'image/gif';
  if(text(0,2)==='BM')return 'image/bmp';
  if(text(0,4)==='RIFF'&&text(8,12)==='WEBP')return 'image/webp';
  if(text(4,8)==='ftyp')for(let i=8;i+4<=Math.min(bytes.length,64);i+=4)if(['avif','avis'].includes(text(i,i+4)))return 'image/avif';
  return null;
}
export function artworkSize(width:number,height:number,edge=384) {
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width*height>40000000||!Number.isFinite(edge)||edge<1||edge>2048)throw Error('표지 해상도 제한');
  const scale=Math.min(1,edge/Math.max(width,height));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}
export async function thumbnail(blob:Blob,edge=384):Promise<string> {
  if(!blob.size||blob.size>ARTWORK_MAX_BYTES)throw Error('20MB 이하의 표지 이미지를 선택하세요.');
  const mime=artworkMime(new Uint8Array(await blob.slice(0,64).arrayBuffer()));
  if(!mime)throw Error('지원하는 표지 형식: JPEG·PNG·WebP·GIF·BMP·AVIF');
  const normalized=blob.slice(0,blob.size,mime);
  let source:CanvasImageSource,width:number,height:number,release=()=>{};
  try {
    const bitmap=await createImageBitmap(normalized);
    source=bitmap;width=bitmap.width;height=bitmap.height;release=()=>bitmap.close();
  } catch {
    const url=URL.createObjectURL(normalized),image=new Image();
    try {
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>{image.onload=null;image.onerror=null;image.src='';reject(Error('표지 읽기 제한 시간 초과'));},10000);
        image.onload=()=>{clearTimeout(timer);resolve();};
        image.onerror=()=>{clearTimeout(timer);reject(Error('이 환경에서 표지를 해독하지 못했습니다.'));};
        image.src=url;
      });
      source=image;width=image.naturalWidth;height=image.naturalHeight;
      release=()=>{image.onload=null;image.onerror=null;image.src='';URL.revokeObjectURL(url);};
    } catch(error) {image.onload=null;image.onerror=null;image.src='';URL.revokeObjectURL(url);throw error;}
  }
  try {
    const size=artworkSize(width,height,edge),canvas=document.createElement('canvas');
    canvas.width=size.width;canvas.height=size.height;
    const context=canvas.getContext('2d');if(!context)throw Error('표지 처리 실패');
    context.fillStyle='#fff';context.fillRect(0,0,size.width,size.height);
    context.drawImage(source,0,0,size.width,size.height);
    return canvas.toDataURL('image/jpeg',0.86);
  } finally {release();}
}
type Picture={data:Uint8Array;format:string};
export async function thumbnailFromPictures(pictures:Picture[] | undefined,preferred?:Picture):Promise<string|undefined> {
  const candidates=[...(preferred?[preferred]:[]),...(pictures??[]).filter(p=>p!==preferred)].slice(0,8);
  let failure:unknown;
  for(const picture of candidates) {
    if(!picture.data.byteLength)continue;
    try {return await thumbnail(new Blob([Uint8Array.from(picture.data)]));}catch(error){failure=error;}
  }
  if(failure)throw failure;
  return undefined;
}
