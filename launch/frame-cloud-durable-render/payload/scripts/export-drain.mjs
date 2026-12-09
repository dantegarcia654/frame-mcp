// Operator-only CLI. No new public administration endpoint or credential.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const atomicJSON=(file,data)=>{const tmp=file+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify(data),{mode:0o644});fs.renameSync(tmp,file);};
import {acquireStartGate} from '../src/deployment-gate.mjs';

const [action,root,token]=process.argv.slice(2);
if(!root||!path.isAbsolute(root))throw new Error('An absolute service root is required.');
const file=path.join(root,'deployment-drain.json');
const read=()=>{try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
if(action==='acquire') {
  let release;const deadline=Date.now()+35_000;while(!(release=acquireStartGate(root))){if(Date.now()>deadline)throw new Error('Export scheduler gate is busy.');await new Promise(r=>setTimeout(r,100));}
  try {
  const current=read();if(current&&current.expires_at>Date.now())throw new Error('Another deployment owns the drain.');
  // Expired drain files are safe to remove, but never replace a live owner's lease.
  if(current)fs.unlinkSync(file);
  const d={token:randomUUID(),created_at:Date.now(),expires_at:Date.now()+10*60_000};
  fs.writeFileSync(file,JSON.stringify(d),{flag:'wx',mode:0o644});console.log(d.token);
  }finally{release();}
}else if(action==='release') {
  const d=read();if(d){if(d.token!==token)throw new Error('Deployment drain owner mismatch.');fs.unlinkSync(file);}
}else if(action==='wait') {
  const deadline=Date.now()+10*60_000;
  for(;;){
    const d=read();if(!d||d.token!==token)throw new Error('Deployment drain lease was lost.');
    d.expires_at=Date.now()+10*60_000;atomicJSON(file,d);
    const tenants=path.join(root,'tenants');let active=0;
    for(const dir of [root,...(fs.existsSync(tenants)?fs.readdirSync(tenants).map(id=>path.join(tenants,id)):[])]){
      const jobs=path.join(dir,'jobs');if(!fs.existsSync(jobs))continue;
      for(const f of fs.readdirSync(jobs).filter(f=>/^[0-9a-f-]{36}\.json$/.test(f))){const j=JSON.parse(fs.readFileSync(path.join(jobs,f),'utf8'));if(j.status==='working')active++;}
    }
    if(!active){console.log('Export workers drained.');break;}
    if(Date.now()>deadline)throw new Error('Exports did not drain; deployment refused.');
    await new Promise(r=>setTimeout(r,1000));
  }
}else throw new Error('Use acquire, wait or release.');
