// A disposable, private FRAME engine for one immutable export. Never writes the
// live project's project.json or holds its operation queue while encoding.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {createHash} from 'node:crypto';
function atomicJSON(file,value){fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});const tmp=file+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value),{mode:0o600});fs.renameSync(tmp,file);}

const dir=path.resolve(process.argv[2]),config=JSON.parse(fs.readFileSync(path.join(dir,'snapshot.json'),'utf8'));
const progressFile=path.join(dir,'progress.json');
let progress={stage:'verifying_sources',progress:0,heartbeat_at:Date.now(),last_progress_at:Date.now()};
const sampleCPU=()=>{try{return fs.readFileSync('/proc/stat','utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);}catch{return null;}};
let cpu=sampleCPU();
const beat=setInterval(()=>{
  try{const next=JSON.parse(fs.readFileSync(progressFile,'utf8'));progress={...progress,...next};}catch{}
  progress.heartbeat_at=Date.now();const next=sampleCPU();
  if(cpu&&next){const d=next.map((v,i)=>v-cpu[i]),total=d.slice(0,8).reduce((a,b)=>a+b,0);if(total>0)progress.cpu_steal_percent=100*d[7]/total;}
  cpu=next;atomicJSON(progressFile,progress);
},1000);beat.unref();
async function sendResult(message){if(process.connected)await new Promise(resolve=>process.send(message,()=>resolve()));}
async function digest(file){const h=createHash('sha256');for await(const b of fs.createReadStream(file))h.update(b);return h.digest('hex');}
async function run() {
  const previousResult=path.join(dir,'worker-result.json');
  if(fs.existsSync(previousResult)){
    const previous=JSON.parse(fs.readFileSync(previousResult,'utf8')),file=path.join(dir,previous.filename);
    if(path.basename(previous.filename)===previous.filename&&fs.existsSync(file)&&await digest(file)===previous.output_sha256){await sendResult({type:'result',ok:true,result:previous});return;}
  }
  const p=config.project,hashFile=path.join(dir,'source-checksums.json');
  const expected=fs.existsSync(hashFile)?JSON.parse(fs.readFileSync(hashFile,'utf8')):null,checksums={};
  for(const id of Object.keys(config.sources)) {
    const a=p.assets[id],s=fs.statSync(a.path),original=config.sources[id];
    if(s.size!==original.size||s.mtimeMs!==original.mtimeMs)throw new Error('Source changed since export was queued: '+id);
    checksums[id]=await digest(a.path);a.renderSha256=checksums[id];
    if(expected&&checksums[id]!==expected[id])throw new Error('Source checksum changed: '+id);
  }
  atomicJSON(hashFile,checksums);
  const verifyDerived=()=>{for(const [file,expected] of Object.entries(config.derived||{})){const s=fs.statSync(file);if(s.size!==expected.size||s.mtimeMs!==expected.mtimeMs)throw new Error('Cached caption or cutout changed after this export was queued; submit a new snapshot.');}};
  verifyDerived();
  const home=path.join(dir,'engine'),projectDir=path.join(home,'projects',p.id),cache=path.join(projectDir,'cache');
  fs.mkdirSync(projectDir,{recursive:true,mode:0o700});
  if(config.sourceCache&&fs.existsSync(config.sourceCache)&&!fs.existsSync(cache))fs.cpSync(config.sourceCache,cache,{recursive:true,mode:fs.constants.COPYFILE_FICLONE});
  verifyDerived();
  for(const r of Object.values(p.rasters||{}))if(r.file?.startsWith(config.sourceCache+path.sep))r.file=cache+r.file.slice(config.sourceCache.length);
  atomicJSON(path.join(projectDir,'project.json'),p);
  // Reserve a private loopback port before loading modules whose BASE is fixed
  // at import. No browser is opened, and this engine cannot see a human session.
  const reserve=net.createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
  Object.assign(process.env,{FRAME_PORT:String(port),FRAME_HOME:home,FRAME_NO_OPEN:'1',FRAME_EXPORT_WORKER:'1',FRAME_DECISIONS:'off',FRAME_PACE:'0',FRAME_EXPORT_PRESET:config.encoderPreset||'veryfast'});
  const {startDaemon}=await import('./daemon.js');const server=startDaemon();
  if(!server.listening)await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  const {engineRequest}=await import('./engine-http.mjs');
  const response=await engineRequest(`http://127.0.0.1:${port}`,'frame_render',{project_id:p.id,quality:config.quality,output_dir:dir,checkpoint_dir:path.join(dir,'checkpoints'),progress_file:progressFile,segment_cache:config.segmentCache});
  if(response.isError)throw new Error(response.content?.find(c=>c.type==='text')?.text||'FRAME render failed.');
  const result=JSON.parse(fs.readFileSync(path.join(projectDir,'project.json'),'utf8')).renders.at(-1);
  if(result?.status!=='done')throw new Error('FRAME did not produce a verified export.');
  atomicJSON(progressFile,{...progress,stage:'validating',progress:.99,heartbeat_at:Date.now(),last_progress_at:Date.now()});
  const {run}=await import('./util.js');
  await run('ffmpeg',['-v','error','-xerror','-i',result.file,'-f','null','-'],{timeout:10*60_000});
  const output_sha256=await digest(result.file);
  const measured=`${result.width}×${result.height}, ${result.duration}s, ${(result.bytes/1e6).toFixed(1)} MB${result.loudness?`, ${result.loudness.lufs} LUFS integrated, true peak ${result.loudness.true_peak_db} dBFS`:''}`;
  const completed={filename:path.basename(result.file),bytes:result.bytes,measured,output_sha256,duration:result.duration,width:result.width,height:result.height};
  atomicJSON(path.join(dir,'worker-result.json'),completed);
  await sendResult({type:'result',ok:true,result:completed});
  clearInterval(beat);server.closeAllConnections();server.close();
}
run().then(()=>process.exit(0),async error=>{clearInterval(beat);await sendResult({type:'result',ok:false,error:String(error.message)});process.exit(1);});
