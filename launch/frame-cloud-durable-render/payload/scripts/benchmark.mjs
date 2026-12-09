// Run only when explicitly requested. Generates no footage and opens no browser;
// the caller supplies an authorized FRAME project snapshot with accessible media.
import fs from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {createRenderService,atomicJSON} from '../src/render-jobs.mjs';

const [source,output]=process.argv.slice(2);
if(!source||!output)throw new Error('Usage: node scripts/benchmark.mjs authorized-project.json output-directory');
const data=JSON.parse(fs.readFileSync(source,'utf8')),p=data.project||data;
const root=path.resolve(output),projects=path.join(root,'projects');fs.mkdirSync(root,{recursive:true});atomicJSON(path.join(projects,p.id,'project.json'),p);
const service=createRenderService({root}),jobs=service.forTenant(root,projects),start=performance.now(),j=jobs.submit(p);
let last='';
try{
  for(;;){
    const s=jobs.status(j.id),label=`${s.stage} ${Math.floor((s.progress||0)*100)}%`;
    if(label!==last){console.error(label);last=label;}
    if(s.status==='failed')throw new Error(s.error);
    if(s.status==='completed'){
      const result={preset:process.env.FRAME_EXPORT_PRESET||'veryfast',seconds:(performance.now()-start)/1000,duration:s.duration,width:s.width,height:s.height,bytes:s.bytes,output_sha256:s.output_sha256,reused:!!j.reused};
      atomicJSON(path.join(root,'benchmark.json'),result);console.log(JSON.stringify(result));break;
    }
    await new Promise(r=>setTimeout(r,500));
  }
}finally{await service.stop();}
