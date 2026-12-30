import { useEffect, useRef } from "react";
/** Reveal a bounded prefix as the end enters view; button remains usable by keyboard. */
export function MoreResults({shown,count,onMore,label}: {shown:number;count:number;onMore:()=>void;label:string}) {
  const button=useRef<HTMLButtonElement>(null),latest=useRef(onMore);latest.current=onMore;
  useEffect(()=>{
    if(shown>=count || !button.current || typeof IntersectionObserver === "undefined")return;
    let requested=false;
    const observer=new IntersectionObserver(entries=>{
      if(!requested&&entries.some(entry=>entry.isIntersecting)){requested=true;observer.disconnect();latest.current();}
    },{rootMargin:"150px"});
    observer.observe(button.current);return()=>observer.disconnect();
  },[shown,count]);
  if(shown>=count)return null;
  return <div className="list-continuation"><button ref={button} className="secondary" onClick={onMore} aria-label={`${label} 더 보기 · ${count}개 중 ${shown}개 표시`}>더 보기</button></div>;
}
