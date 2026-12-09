import fs from 'node:fs';
import path from 'node:path';

const birth=pid=>{try{return fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim()+':'+fs.readFileSync('/proc/'+pid+'/stat','utf8').split(') ').at(-1).split(' ')[19];}catch{return null;}};

// Shared by the scheduler and deployment CLI: publishing a working job and
// acquiring a drain cannot pass each other between a check and worker startup.
export function acquireStartGate(root) {
  const file=path.join(root,'export-start.lock');let fd;
  try{fd=fs.openSync(file,'wx',0o644);}catch(e){
    if(e.code!=='EEXIST')throw e;
    // The critical section is synchronous and only publishes/forks a job. A
    // leftover lock after a crash is recoverable; it never spans an encode.
    try{if(Date.now()-fs.statSync(file).mtimeMs>30_000){
      let owner=null;try{owner=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}
      let alive=false;try{if(owner?.pid){process.kill(owner.pid,0);alive=true;}}catch{}
      if(!alive||(owner.birth&&birth(owner.pid)!==owner.birth))fs.unlinkSync(file);
    }}catch{}
    return null;
  }
  fs.writeSync(fd,JSON.stringify({pid:process.pid,birth:birth(process.pid)}));
  return ()=>{fs.closeSync(fd);fs.rmSync(file,{force:true});};
}
