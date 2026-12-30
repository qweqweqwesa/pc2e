export function startBuildProgress(label,report,{now=Date.now,interval=setInterval,cancel=clearInterval,every=10000}={}) {
  const start=now();let last=start,stopped=false;
  const timer=interval(()=>{
    if(!stopped&&now()-last>=every)report(`진행 중: ${label} · 경과 ${Math.floor((now()-start)/1000)}초 · 출력 대기 ${Math.floor((now()-last)/1000)}초`);
  },every);
  timer?.unref?.();
  return {activity(){last=now();},stop(){if(!stopped){stopped=true;cancel(timer);}}};
}

// Percentages mark completed pipeline stages, never an estimate of remaining time.
export function createBuildDisplay({stdout=process.stdout,stderr=process.stderr,now=Date.now}={}) {
  let percent=0,label='',started=now(),active=false,closed=false;
  function clear() {if(active&&stdout.isTTY)stdout.write('\r\x1b[2K');active=false;}
  function render(pulse=false) {
    if(closed||!label)return;
    if(pulse&&!stdout.isTTY)return;
    const elapsed=Math.max(0,Math.floor((now()-started)/1000));
    const message=`[${percent}%] ${label}${pulse?` · 경과 ${elapsed}초`:''}`;
    if(stdout.isTTY){clear();stdout.write(message);active=true;}
    else stdout.write(message+'\n');
  }
  return {
    stage(value,text) {
      if(closed)return;
      if(!Number.isInteger(value)||value<percent||value<0||value>=100)throw Error('진행 단계 범위 오류');
      percent=value;label=text;started=now();render();
    },
    pulse(){render(true);},
    complete(text='앱 업데이트 완료') {if(closed)return;clear();closed=true;percent=100;stdout.write(`[100%] ${text}\n`);},
    fail(message,details='',logPath='') {
      if(closed)return;clear();closed=true;
      stderr.write(`실패: ${label||'준비'} (${percent}%)\n${message}\n${details?details+'\n':''}${logPath?'로그: '+logPath+'\n':''}`);
    },
  };
}
