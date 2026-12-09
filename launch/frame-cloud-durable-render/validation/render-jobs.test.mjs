import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {spawnSync,fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRenderService,atomicJSON,renderFingerprint} from '../src/render-jobs.mjs';
import {renderBounded} from '../src/bounded-render.mjs';
import {runFfmpeg} from '../src/render.js';
import {probe} from '../src/media.js';
import {acquireStartGate} from '../src/deployment-gate.mjs';
import {createRemoteStudio} from '../src/remote-studio.js';
import {engineClient} from '../src/remote-run.js';

const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'frame-export-test-'));
const wait=async fn=>{const end=Date.now()+30_000;for(;;){const value=fn();if(value)return value;if(Date.now()>end)throw new Error('Timed out waiting for export test.');await new Promise(r=>setTimeout(r,30));}};
function fixture(root,duration=1.2){
  const source=path.join(root,'source.mp4');
  const r=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i',`testsrc2=size=160x240:rate=30:duration=${duration}`,'-f','lavfi','-i',`sine=frequency=440:duration=${duration}`,'-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-shortest',source]);assert.equal(r.status,0,r.stderr?.toString());
  return {id:'p_test',name:'Export fixture',version:1,width:160,height:240,fps:30,assets:{a1:{id:'a1',kind:'video',name:'source.mp4',path:source,duration,width:160,height:240,hasAudio:true}},clips:[{id:'c1',kind:'video',asset:'a1',track:'V1',start:0,in:0,out:duration,speed:1,fit:'contain',scale:1,x:0,y:0,volume:1}],tracks:['V1','V2','A1','T1'],renders:[],feed:[],markers:[],inbox:[],rasters:{},fx:{},revisions:[]};
}
function fakeWorker(root){const f=path.join(root,'worker.mjs');fs.writeFileSync(f,`import fs from 'node:fs';import path from 'node:path';const dir=process.argv[2];const c=JSON.parse(fs.readFileSync(path.join(dir,'snapshot.json')));const mark=path.join(dir,'verified-window');if(!fs.existsSync(mark))fs.writeFileSync(mark,'keep');fs.writeFileSync(path.join(dir,'started'),String(Date.now()));setTimeout(()=>{fs.writeFileSync(path.join(dir,'test.mp4'),'verified by fake fixture');process.send({type:'result',ok:true,result:{filename:'test.mp4',duration:c.project.clips[0].out,bytes:24,secret_visible:!!process.env.FRAME_DRIVE_CLIENT_SECRET||!!process.env.AWS_SECRET_ACCESS_KEY}});process.exit(0);},1500);`);return f;}

test('render fingerprint ignores unused imports/feed but includes geometry and source changes',()=>{
  const root=temp();try{const p=fixture(root),first=renderFingerprint(p);p.feed.push({message:'hello'});p.assets.a2={...p.assets.a1,id:'a2'};assert.equal(renderFingerprint(p),first);p.clips[0].scale=.55;assert.notEqual(renderFingerprint(p),first);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('queued snapshot stays immutable; duplicate requests reuse a job; cancel is terminal',async()=>{
  const root=temp(),p=fixture(root),worker=fakeWorker(root),service=createRenderService({root,worker,pollMs:20});
  try{
    const jobs=service.forTenant(root,path.join(root,'projects'));const j=jobs.submit(p);assert.equal(jobs.submit(p).id,j.id);p.clips[0].out=.4;
    const saved=JSON.parse(fs.readFileSync(path.join(root,'exports',j.id,'snapshot.json')));assert.equal(saved.project.clips[0].out,1.2);
    await wait(()=>fs.existsSync(path.join(root,'exports',j.id,'started')));await jobs.cancel(j.id);await wait(()=>jobs.status(j.id).status==='cancelled');assert.equal((await jobs.cancel(j.id)).status,'cancelled');
  }finally{await service.stop();fs.rmSync(root,{recursive:true,force:true});}
});
test('restart resumes saved snapshot; deployment drain blocks new work and releases safely',async()=>{
  const root=temp(),p=fixture(root),worker=fakeWorker(root);let service=createRenderService({root,worker,pollMs:20});
  try{
    let jobs=service.forTenant(root,path.join(root,'projects'));const j=jobs.submit(p);await wait(()=>fs.existsSync(path.join(root,'exports',j.id,'started')));
    const mark=path.join(root,'exports',j.id,'verified-window'),mtime=fs.statSync(mark).mtimeMs;
    atomicJSON(path.join(root,'deployment-drain.json'),{token:'test',expires_at:Date.now()+60_000});await wait(()=>jobs.status(j.id).status==='queued');
    await service.stop();service=createRenderService({root,worker,pollMs:20});jobs=service.forTenant(root,path.join(root,'projects'));
    assert.equal(jobs.status(j.id).stage,'waiting_for_deployment');const second=jobs.submit({...p,version:2,clips:[{...p.clips[0],scale:.9}]});assert.equal(jobs.status(second.id).status,'queued');
    fs.unlinkSync(path.join(root,'deployment-drain.json'));await wait(()=>jobs.status(j.id).status==='completed');assert.equal(fs.statSync(mark).mtimeMs,mtime);assert.equal(jobs.status(j.id).attempts,2);
  }finally{await service.stop();fs.rmSync(root,{recursive:true,force:true});}
});
test('export workers do not inherit gateway or storage credentials',async()=>{
  const root=temp(),p=fixture(root),service=createRenderService({root,worker:fakeWorker(root),pollMs:20,env:{FRAME_DRIVE_CLIENT_SECRET:'test-only-secret',AWS_SECRET_ACCESS_KEY:'test-only-key'}});
  try{const jobs=service.forTenant(root,path.join(root,'projects')),j=jobs.submit(p);const done=await wait(()=>jobs.status(j.id).status==='completed'&&jobs.status(j.id));assert.equal(done.secret_visible,false);}finally{await service.stop();fs.rmSync(root,{recursive:true,force:true});}
});
test('scheduler startup gate serializes deployment acquisition',()=>{
  const root=temp();try{const release=acquireStartGate(root);assert.equal(acquireStartGate(root),null);release();const next=acquireStartGate(root);assert.equal(typeof next,'function');fs.utimesSync(path.join(root,'export-start.lock'),new Date(0),new Date(0));assert.equal(acquireStartGate(root),null);next();atomicJSON(path.join(root,'export-start.lock'),{pid:99999999});fs.utimesSync(path.join(root,'export-start.lock'),new Date(0),new Date(0));assert.equal(acquireStartGate(root),null);const recovered=acquireStartGate(root);assert.equal(typeof recovered,'function');recovered();}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('queued jobs are bounded without rejecting a duplicate export',async()=>{
  const root=temp(),p=fixture(root);atomicJSON(path.join(root,'deployment-drain.json'),{token:'test',expires_at:Date.now()+60_000});
  const service=createRenderService({root,worker:fakeWorker(root),pollMs:20});
  try{const jobs=service.forTenant(root,path.join(root,'projects'));const first=jobs.submit(p);for(let i=1;i<20;i++)jobs.submit({...p,clips:[{...p.clips[0],scale:1+i/100}]});assert.equal(jobs.submit(p).id,first.id);assert.throws(()=>jobs.submit({...p,clips:[{...p.clips[0],scale:2}]}),/queue is full/);}finally{await service.stop();fs.rmSync(root,{recursive:true,force:true});}
});
test('a hard-killed gateway reclaims only its leased orphan and resumes the same job',async()=>{
  const root=temp(),p=fixture(root),worker=fakeWorker(root),module=fileURLToPath(new URL('../src/render-jobs.mjs',import.meta.url));
  atomicJSON(path.join(root,'fixture.json'),p);
  const controller=path.join(root,'controller.mjs');
  fs.writeFileSync(controller,`import fs from 'node:fs';import {createRenderService} from ${JSON.stringify(module)};const root=${JSON.stringify(root)};const service=createRenderService({root,worker:${JSON.stringify(worker)},pollMs:20});const j=service.forTenant(root,root+'/projects').submit(JSON.parse(fs.readFileSync(root+'/fixture.json')));process.send(j.id);setInterval(()=>{},1000);`);
  const child=fork(controller,[],{stdio:['ignore','ignore','pipe','ipc']});let service;
  try{
    const id=await new Promise((resolve,reject)=>{child.once('message',resolve);child.once('error',reject);});await wait(()=>fs.existsSync(path.join(root,'exports',id,'started')));
    const mark=path.join(root,'exports',id,'verified-window'),mtime=fs.statSync(mark).mtimeMs;
    const exited=new Promise(r=>child.once('exit',r));child.kill('SIGKILL');await exited;
    service=createRenderService({root,worker,pollMs:20});const jobs=service.forTenant(root,path.join(root,'projects'));
    const done=await wait(()=>{const j=jobs.status(id);if(j.status==='failed')throw new Error(j.error);return j.status==='completed'?j:null;});
    assert.equal(done.attempts,2);assert.equal(fs.statSync(mark).mtimeMs,mtime);assert.equal(jobs.list().length,1);
  }finally{child.kill();await service?.stop();fs.rmSync(root,{recursive:true,force:true});}
});
test('checkpointed video survives interruption, reuses verified windows and repairs corruption',async()=>{
  const root=temp();try{
    const p=fixture(root,2.2),cache=path.join(root,'checkpoints'),file=path.join(root,'final.mp4'),o={file,quality:'draft',assetPath:a=>a.path,checkpointDir:cache,windowSeconds:1};
    await assert.rejects(renderBounded(p,o,(n,d)=>{if(d?.completed_windows===1)throw new Error('simulated restart');}),/simulated restart/);
    const first=path.join(cache,'00000.mkv'),mtime=fs.statSync(first).mtimeMs,reused=[];
    await renderBounded(p,o,(n,d)=>{if(d?.reused_window)reused.push(d.completed_windows);});assert.ok(reused.includes(1));assert.equal(fs.statSync(first).mtimeMs,mtime);
    fs.writeFileSync(first,'corrupt');await renderBounded(p,o);assert.ok(fs.statSync(first).size>7);const info=await probe(file);assert.ok(Math.abs(info.duration-2.2)<.07);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('a new export reuses unchanged picture windows and invalidates resized windows',async()=>{
  const root=temp();try{
    const p=fixture(root,2.2);p.assets.a1.renderSha256='fixture';p.clips=[{...p.clips[0],out:1},{...p.clips[0],id:'c2',start:1,in:1}];
    const o={quality:'draft',assetPath:a=>a.path,windowSeconds:1,segmentCache:path.join(root,'shared')};
    await renderBounded(p,{...o,file:path.join(root,'one.mp4'),checkpointDir:path.join(root,'job1')});
    p.clips[1].scale=.55;const reused=[];
    await renderBounded(p,{...o,file:path.join(root,'two.mp4'),checkpointDir:path.join(root,'job2')},(n,d)=>{if(d?.reused_window)reused.push(d.completed_windows);});
    assert.deepEqual(reused,[1]);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('watchdog rejects repeated nonadvancing status packets, not a slow advancing encoder',async()=>{
  const root=temp();try{
    const frozen=path.join(root,'frozen.mjs');fs.writeFileSync(frozen,`setInterval(()=>process.stdout.write('frame=0\\nout_time_us=0\\nprogress=continue\\n'),25);`);
    await assert.rejects(runFfmpeg([frozen],1,()=>{},1,{command:process.execPath,stallMs:150}),/stalled twice/);
    const slow=path.join(root,'slow.mjs');fs.writeFileSync(slow,`let n=0;const t=setInterval(()=>{process.stdout.write('frame='+n+'\\nout_time_us='+n*10000+'\\n');if(n++===6){clearInterval(t);process.exit(0);}},60);`);
    await runFfmpeg([slow],1,()=>{},1,{command:process.execPath,stallMs:180});
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('real isolated FRAME worker exports while the live project is changed, and leaves it untouched',async()=>{
  const root=temp(),p=fixture(root),projects=path.join(root,'projects'),file=path.join(projects,p.id,'project.json');atomicJSON(file,p);
  const before=JSON.stringify(p),service=createRenderService({root,pollMs:20,env:{FRAME_CHROME:'/nonexistent/frame-export-test'}});
  try{
    const jobs=service.forTenant(root,projects),j=jobs.submit(p);p.clips[0].scale=.55;p.version++;atomicJSON(file,p);
    const result=await wait(()=>{const s=jobs.status(j.id);if(s.status==='failed')throw new Error(s.error);return s.status==='completed'?s:null;});
    assert.equal(result.duration,1.2);assert.equal(result.width,160);assert.equal(JSON.parse(fs.readFileSync(file)).clips[0].scale,.55);assert.equal(JSON.parse(fs.readFileSync(file)).renders.length,0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root,'exports',j.id,'snapshot.json'))).project.clips[0].scale,1);
    assert.ok(result.output_sha256);assert.notEqual(JSON.stringify(p),before);
  }finally{await service.stop();fs.rmSync(root,{recursive:true,force:true});}
});

test('MCP edits never submit exports; export status exposes progress and reconciles interrupted cards',async()=>{
  const root=temp(),p=fixture(root),projects=path.join(root,'projects');fs.mkdirSync(path.join(projects,p.id),{recursive:true});atomicJSON(path.join(projects,p.id,'project.json'),p);
  const service=createRenderService({root,worker:fakeWorker(root),pollMs:20}),jobs=service.forTenant(root,projects),calls=[];
  const legacy='11111111-1111-4111-8111-111111111111';atomicJSON(path.join(root,'jobs',legacy+'.json'),{id:legacy,project_id:p.id,status:'interrupted',quality:'final',created_at:1});
  p.renders.push({id:'r_old',status:'rendering',progress:.45,file:path.join(root,'exports',legacy,'old.mp4')});
  const token='export-test-token-'.repeat(3);
  const server=createRemoteStudio({root,publicUrl:'http://127.0.0.1',token,projectsDir:projects,readProject:()=>structuredClone(p),renderJobs:jobs,callEngine:async(name,args)=>{
    calls.push(name);if(name==='frame_edit'){Object.assign(p.clips[0],args.ops[0]);p.version++;return {content:[{type:'text',text:'1. ✓ Updated'}]};}throw new Error('Unexpected engine call '+name);
  }});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const call=async(name,args)=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/mcp`,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});const rpc=await response.json();if(rpc.error)throw new Error(JSON.stringify(rpc.error));assert.equal(rpc.result.isError,undefined,rpc.result.content?.[0]?.text);return rpc.result;};
  try{
    const edited=await call('frame_set_clip',{project_id:p.id,clip_id:'c1',scale:.55});assert.deepEqual(calls,['frame_edit']);assert.equal(jobs.list().length,1);assert.equal(edited._meta.editor.renders.find(r=>r.id==='r_old').status,'interrupted');
    const r=await call('frame_render_start',{project_id:p.id,quality:'draft'});assert.ok(r.structuredContent.job_id);assert.deepEqual(calls,['frame_edit']);
    const status=await call('frame_render_status',{job_id:r.structuredContent.job_id});assert.ok(status.structuredContent.stage);assert.equal(typeof status.structuredContent.progress,'number');assert.equal(typeof status.structuredContent.elapsed_seconds,'number');assert.ok(!JSON.stringify(status.structuredContent).includes(root));
    const cancelled=await call('frame_render_cancel',{job_id:r.structuredContent.job_id});assert.equal(cancelled.structuredContent.status,'cancelled');
    p.paused=true;await assert.rejects(call('frame_render_start',{project_id:p.id}),/paused/);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));await service.stop();fs.rmSync(root,{recursive:true,force:true});}
});

test('completed worker exports enter live history exactly once without overwriting edits',async()=>{
  const root=temp(),p=fixture(root),home=path.join(root,'live-engine'),projects=path.join(home,'projects');atomicJSON(path.join(projects,p.id,'project.json'),p);
  const reserve=net.createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
  const engine=engineClient({port,home,env:{FRAME_EXPORTS_DIR:path.join(root,'exports'),FRAME_CHROME:'/nonexistent/frame-export-history-test'}});
  const record=async(dir,j)=>{const r=await engine.call('frame_record_export',{project_id:j.project_id,job_id:j.id});if(r.isError)throw new Error(r.content[0].text);};
  const service=createRenderService({root,pollMs:20,onComplete:record,env:{FRAME_CHROME:'/nonexistent/frame-export-history-test'}});
  try{
    await engine.ensure();const jobs=service.forTenant(root,projects),j=jobs.submit(p);
    const edit=await engine.call('frame_edit',{project_id:p.id,fast:true,ops:[{op:'update_clip',id:'c1',scale:.55}]});assert.ok(!edit.isError);
    await wait(()=>{const s=jobs.status(j.id);if(s.status==='failed')throw new Error(s.error);return s.status==='completed'&&!s.record_pending;});
    await record(root,{...j,status:'completed'});
    const saved=JSON.parse(fs.readFileSync(path.join(projects,p.id,'project.json')));assert.equal(saved.clips[0].scale,.55);assert.equal(saved.renders.length,1);assert.equal(saved.projectEvents.filter(e=>e.type==='render.completed').length,1);
    const events=await engine.call('frame_events',{project_id:p.id});assert.ok(!events.isError);assert.equal(JSON.parse(events.content[0].text).events.filter(e=>e.type==='render.completed').length,1);
  }finally{await service.stop();engine.stop();await new Promise(r=>setTimeout(r,100));fs.rmSync(root,{recursive:true,force:true});}
});
