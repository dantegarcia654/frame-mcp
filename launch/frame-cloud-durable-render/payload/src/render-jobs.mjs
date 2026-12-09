import fs from 'node:fs';
import path from 'node:path';
import {fork,spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {VERSION} from './util.js';
import {acquireStartGate} from './deployment-gate.mjs';

export const active = new Set(['queued', 'working']);
export function atomicJSON(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), {mode:0o600});
  fs.renameSync(tmp, file);
}
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const sha = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function derivedInputs(p,sourceCache) {
  const files=new Set(p.clips.filter(c=>c.kind==='text').map(c=>p.rasters?.[c.id]?.file).filter(Boolean));
  if(sourceCache)for(const id of new Set(p.clips.map(c=>c.asset).filter(Boolean)))if(p.assets[id]?.cutout)for(const suffix of ['.matte.mp4','.track.json']){const file=path.join(sourceCache,id+suffix);if(fs.existsSync(file))files.add(file);}
  return Object.fromEntries([...files].sort().map(file=>{const s=fs.statSync(file);return [file,{size:s.size,mtimeMs:s.mtimeMs}];}));
}
export function renderFingerprint(p, quality='final',sourceCache) {
  const assets = [...new Set(p.clips.map(c=>c.asset).filter(Boolean))].sort().map(id=>{
    const a=p.assets[id]; if(!a?.path)throw new Error('Missing source '+id);
    const s=fs.statSync(a.path);
    return [id, Object.fromEntries(['id','path','kind','duration','width','height','hasAudio','cutout'].filter(k=>a[k]!==undefined).map(k=>[k,a[k]])), s.size, s.mtimeMs];
  });
  return sha([VERSION,process.env.FRAME_EXPORT_PRESET||'veryfast',quality,p.width,p.height,p.fps,p.clips,assets,derivedInputs(p,sourceCache)]);
}
export function drainState(root) {
  try { const d=read(path.join(root,'deployment-drain.json'));return d.expires_at>Date.now()?d:null; }
  catch(e){if(e.code==='ENOENT')return null;throw new Error('Deployment drain state is unreadable; exports remain paused.');}
}

// One bounded export worker across accounts. Interactive engine calls never wait
// behind it. The persistent snapshot and checkpoint directory survive restarts.
export function createRenderService({root, worker=fileURLToPath(new URL('./render-worker.mjs',import.meta.url)), pollMs=1000, env={}, onComplete=null, log=()=>{}}) {
  const allowedEnv=new Set(['PATH','HOME','USERPROFILE','LANG','LC_ALL','TMPDIR','TMP','TEMP','SystemRoot','WINDIR','FRAME_CHROME']);
  const workerEnv=Object.fromEntries(Object.entries({...process.env,...env}).filter(([key])=>allowedEnv.has(key)));
  const tenants=new Map(),recording=new Set(); let running=null,stopping=false,ticking=false;
  const listFiles=t=>fs.readdirSync(t.jobs).filter(f=>/^[0-9a-f-]{36}\.json$/.test(f));
  function allJobs(){return [...tenants.values()].flatMap(t=>listFiles(t).map(f=>({t,j:read(path.join(t.jobs,f))})));}
  function save(t,j){j.updated_at=Date.now();atomicJSON(path.join(t.jobs,j.id+'.json'),j);}
  function status(t,id) {
    if(!/^[0-9a-f-]{36}$/.test(id))throw new Error('Invalid job_id');
    const j=read(path.join(t.jobs,id+'.json'));
    if(j.status==='working')try {
      const pr=read(path.join(t.exports,id,'progress.json'));
      for(const k of ['stage','progress','completed_windows','total_windows','reused_windows','heartbeat_at','last_progress_at','cpu_steal_percent'])if(pr[k]!==undefined)j[k]=pr[k];
    }catch{}
    j.elapsed_seconds=Math.max(0,((j.completed_at||Date.now())-(j.started_at||j.created_at))/1000);
    j.queue_position=j.status==='queued'?allJobs().filter(x=>x.j.status==='queued').sort((a,b)=>a.j.created_at-b.j.created_at).findIndex(x=>x.j.id===id)+1:0;
    if(j.status==='queued'&&drainState(root))j.stage='waiting_for_deployment';
    return j;
  }
  function killWorker(r,reason) {
    if(r.reason)return; r.reason=reason;
    const signal=s=>{try{if(process.platform!=='win32')process.kill(-r.child.pid,s);else r.child.kill(s);}catch{}};
    signal('SIGTERM');r.killTimer=setTimeout(()=>signal('SIGKILL'),5000);r.killTimer.unref();
  }
  async function tick() {
    if(ticking||stopping)return; ticking=true;
    let release;
    try {
      release=acquireStartGate(root);if(!release)return;
      if(onComplete)for(const {t,j} of allJobs().filter(x=>x.j.status==='completed'&&x.j.record_pending)){
        if(recording.has(j.id))continue;recording.add(j.id);
        Promise.resolve().then(()=>onComplete(t.dir,j)).then(()=>{const latest=read(path.join(t.jobs,j.id+'.json'));delete latest.record_pending;save(t,latest);}).catch(e=>log('Export history update pending: '+e.message)).finally(()=>recording.delete(j.id));
      }
      if(drainState(root)){if(running)killWorker(running,'deployment');return;}
      if(running)return;
      const next=allJobs().filter(x=>x.j.status==='queued'&&x.j.schema===1).sort((a,b)=>a.j.created_at-b.j.created_at)[0];
      if(!next)return;
      const {t,j}=next,dir=path.join(t.exports,j.id),snapshot=path.join(dir,'snapshot.json');
      if(!fs.existsSync(snapshot)){j.status='failed';j.error='The saved export snapshot is missing.';save(t,j);return;}
      j.lease=randomUUID();j.status='working';j.stage='preparing';j.started_at ||= Date.now();j.attempts=(j.attempts||0)+1;delete j.error;save(t,j);
      let child;try{child=fork(worker,[dir],{detached:process.platform!=='win32',stdio:['ignore','ignore','pipe','ipc'],env:{...workerEnv,FRAME_NO_OPEN:'1',FRAME_EXPORT_LEASE:j.lease}});}catch(error){j.status='failed';j.error='Export worker could not start: '+error.message;save(t,j);return;}
      const r=running={t,j,child,reason:null,tail:''};
      child.stderr.on('data',b=>{r.tail=(r.tail+b).slice(-2000);});
      child.on('message',m=>{if(m?.type==='result')r.result=m;});
      let finished=false;
      const finish=error=>{
        if(finished)return;finished=true;clearTimeout(r.killTimer);
        try {
          try{Object.assign(j,read(path.join(t.exports,j.id,'progress.json')));}catch{}
          if(r.reason==='cancelled'){j.status='cancelled';j.stage='cancelled';j.completed_at=Date.now();}
          else if(r.reason){j.status='queued';j.stage='resuming';}
          else if(!error&&r.result?.ok){Object.assign(j,r.result.result,{status:'completed',stage:'completed',progress:1,completed_at:Date.now(),record_pending:!!onComplete});for(const name of ['checkpoints','engine'])fs.rmSync(path.join(t.exports,j.id,name),{recursive:true,force:true});}
          else{j.status='failed';j.stage='failed';j.error=String(r.result?.error||error?.message||r.tail||'Export worker exited without a result.').slice(-1200);j.completed_at=Date.now();}
          delete j.worker_pid;save(t,j);
        }finally{if(running===r)running=null;void tick();}
      };
      child.on('error',finish);child.on('exit',(code,signal)=>finish(code===0?null:new Error(`Export worker stopped (${signal||code}).`)));
      j.worker_pid=child.pid;save(t,j);
    }catch(e){log('export scheduler: '+e.message);}finally{release?.();ticking=false;}
  }
  function forTenant(dir,projectsDir) {
    if(tenants.has(dir))return tenants.get(dir).api;
    const relative=path.relative(root,dir);if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Export tenant must be inside its service root.');
    const t={dir,projectsDir,jobs:path.join(dir,'jobs'),exports:path.join(dir,'exports')};
    for(const d of [t.jobs,t.exports])fs.mkdirSync(d,{recursive:true,mode:0o700});
    tenants.set(dir,t);
    for(const f of listFiles(t)) {
      const j=read(path.join(t.jobs,f));
      if(active.has(j.status)||(j.schema===1&&j.status==='interrupted')) {
        if(j.schema===1&&j.worker_pid){
          let alive=false;try{process.kill(j.worker_pid,0);alive=true;}catch{}
          if(alive){
            let owned=false;
            if(process.platform==='linux')try{owned=!!j.lease&&fs.readFileSync(`/proc/${j.worker_pid}/environ`,'utf8').split('\0').includes('FRAME_EXPORT_LEASE='+j.lease);}catch{}
            else {const cmd=spawnSync('ps',['-p',String(j.worker_pid),'-o','command='],{encoding:'utf8'}).stdout||'';owned=cmd.includes(worker)&&cmd.includes(path.join(t.exports,j.id));}
            if(!owned){j.status='failed';j.error='An existing worker could not be safely identified; refusing a duplicate export.';save(t,j);continue;}
            // A gateway SIGKILL may orphan its detached worker. Verify the unique
            // lease before stopping that job's group, never an arbitrary PID.
            try{if(process.platform!=='win32')process.kill(-j.worker_pid,'SIGKILL');else process.kill(j.worker_pid,'SIGKILL');}catch{}
          }
        }
        // Only our saved snapshots can resume. Never render a legacy job against
        // whatever edits happen to be in the live project after a restart.
        j.status=j.schema===1&&fs.existsSync(path.join(t.exports,j.id,'snapshot.json'))?'queued':'interrupted';
        j.stage=j.status==='queued'?'resuming':'interrupted';delete j.worker_pid;save(t,j);
      }
    }
    t.api={
      submit(p,quality='final') {
        if(!['final','draft'].includes(quality))throw new Error('Invalid export quality.');
        const sourceCache=path.join(projectsDir,p.id,'cache'),fingerprint=renderFingerprint(p,quality,sourceCache);
        for(const f of listFiles(t)) {
          const j=read(path.join(t.jobs,f));
          if(j.project_id===p.id&&j.fingerprint===fingerprint&&(['completed',...active].includes(j.status))) {
            if(j.status==='completed'&&!fs.existsSync(path.join(t.exports,j.id,j.filename)))continue;
            return {...status(t,j.id),reused:true};
          }
        }
        if(allJobs().filter(x=>active.has(x.j.status)).length>=20)throw new Error('The export queue is full. Your timeline is saved; retry the export shortly.');
        const id=randomUUID(),out=path.join(t.exports,id);fs.mkdirSync(out,{mode:0o700});
        // A fresh deep snapshot: neither later edits nor feed/raster changes can
        // alter a queued export's timeline or source selection.
        const snapshot=structuredClone(p);
        snapshot.renders=[];snapshot.feed=[];snapshot.inbox=[];snapshot.paused=false;
        const sources=Object.fromEntries([...new Set(p.clips.map(c=>c.asset).filter(Boolean))].map(id=>{const s=fs.statSync(p.assets[id].path);return [id,{size:s.size,mtimeMs:s.mtimeMs}];}));
        atomicJSON(path.join(out,'snapshot.json'),{project:snapshot,quality,fingerprint,sources,encoderPreset:process.env.FRAME_EXPORT_PRESET||'veryfast',segmentCache:path.join(dir,'render-cache'),sourceCache,derived:derivedInputs(p,sourceCache)});
        const j={schema:1,id,project_id:p.id,version:p.version,rev:fingerprint,fingerprint,quality,status:'queued',stage:'queued',progress:0,created_at:Date.now()};
        save(t,j);void tick();return j;
      },
      status:id=>status(t,id),
      list:()=>listFiles(t).map(f=>status(t,path.basename(f,'.json'))),
      async cancel(id) {
        const j=status(t,id);if(!active.has(j.status))return j;
        if(running?.j.id===id){const r=running;const exited=new Promise(resolve=>r.child.once('exit',resolve));killWorker(r,'cancelled');await exited;return status(t,id);}
        else{j.status='cancelled';j.stage='cancelled';j.completed_at=Date.now();save(t,j);}
        return {...j,status:'cancelled',stage:'cancelled'};
      },
    };
    void tick();return t.api;
  }
  const timer=setInterval(()=>void tick(),pollMs);timer.unref();
  return {forTenant,
    async stop(){stopping=true;clearInterval(timer);if(running){const r=running;killWorker(r,'shutdown');await new Promise(resolve=>r.child.once('exit',resolve));}},
  };
}
