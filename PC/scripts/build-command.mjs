import {spawn} from 'node:child_process';
import {startBuildProgress} from './build-progress.mjs';
export function buildFailureDetails(output) {
  const text=String(output).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').trim();
  const lines=text.split(/\r?\n/);
  const start=lines.findIndex(line=>/^(?:failures:|---- .+ (?:stdout|stderr) ----|error(?:\[[^\]]+\])?:|npm (?:ERR!|error)|Error:|Traceback|✖ failing tests:|not ok\b)/i.test(line.trim()));
  const relevant=start<0?lines.slice(-40):lines.slice(start);
  return relevant.slice(0,120).map(line=>line.length>1000?line.slice(0,1000)+'…':line).join('\n')+(relevant.length>120?'\n… 전체 내용은 로그에 있습니다.':'');
}
export async function executeBuildCommand(command,args,{
  cwd,capture=false,quiet=false,label=`${command} ${args.join(' ')}`,report=()=>{},writeLog=()=>{},
  stdout=process.stdout,stderr=process.stderr,progressOptions,
}={}) {
  const child=spawn(command,args,{cwd,windowsHide:true,stdio:['inherit','pipe','pipe']});
  const progress=startBuildProgress(label,report,progressOptions);let output='';const tails=['',''];
  const complete=new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',(code,signal)=>code===0?resolve():reject(new Error(`${label} failed (${signal?`signal ${signal}`:`exit ${code}`}).`)));
  });
  // Decode both streams before buffering so split UTF-8 diagnostics stay readable.
  for (const [source,sink,isOutput] of [[child.stdout,stdout,true],[child.stderr,stderr,false]]) {
    source.setEncoding('utf8');
    source.on('data',chunk=>{
      progress.activity();writeLog(chunk);
      const index=isOutput?0:1;tails[index]=(tails[index]+chunk).slice(-256*1024);
      if(isOutput&&capture)output+=chunk;
      else if(!quiet)sink.write(chunk);
    });
  }
  try {await complete;return output.trim();}
  catch(error) {error.diagnostics=buildFailureDetails(tails.join("\n"));throw error;}
  finally {progress.stop();}
}
