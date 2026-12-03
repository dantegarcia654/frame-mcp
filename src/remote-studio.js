// Authenticated, single-tenant remote MCP preview. All edits use the existing Frame daemon.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const URI='ui://frame/studio/v1.html', SKILL='frame://skills/short-form/v1';
const MODERN='2026-07-28', LEGACY=['2025-11-25','2025-06-18','2025-03-26'];
const INFO={name:'frame-studio',title:'FRAME Studio',version:'0.1.0'};
const str={type:'string'},num={type:'number'},pid={project_id:str};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const tool=(name,description,properties,required,readOnlyHint=false,ui=false)=>({name,description,inputSchema:schema(properties,required),annotations:{readOnlyHint,destructiveHint:!readOnlyHint,openWorldHint:false},...(ui?{_meta:{ui:{resourceUri:URI},'openai/outputTemplate':URI}}:{})});
const TOOLS=[
 tool('frame_create_project','Create a real editable video project in the remote workspace. Returns its ID.',{name:str,aspect:{type:'string',enum:['9:16','16:9','1:1']}},['name']),
 tool('frame_import_media','Import an already staged media handle; no local paths or external URLs.',{...pid,media_id:str},['project_id','media_id']),
 tool('frame_add_clip','Place an imported asset on the actual timeline.',{...pid,asset_id:str},['project_id','asset_id']),
 tool('frame_trim_clip','Shorten a footage clip at the end by the given seconds.',{...pid,clip_id:str,seconds:num},['project_id','clip_id','seconds']),
 tool('frame_studio','Open the interactive FRAME timeline. The app displays the project; do not repeat its contents.',pid,['project_id'],true,true),
 tool('frame_project_state','Read a compact project summary; detailed timeline is available to the app.',pid,['project_id'],true),
 tool('frame_preview','Return a real composited frame: a compact model thumbnail and a larger app image.',{...pid,time:num},['project_id','time'],true),
 tool('frame_render_start','Queue a real MP4 export of the timeline as it exists when the worker starts; return a job ID immediately.',{...pid,quality:{type:'string',enum:['draft','final']}},['project_id']),
 tool('frame_render_status','Read the saved status and export handle of a render job.',{job_id:str},['job_id'],true),
 tool('frame_events','Read persisted project events after an independent cursor.',{...pid,cursor:str,limit:{type:'integer',minimum:1,maximum:100}},['project_id'],true),
 tool('frame_read_skill','Read the current versioned short-form editing recipe.',{},[],true)
];
const RECIPE='Short-form edit, v1. Use authorized source footage only. Import media, place selected shots, preserve speech, trim unwanted material, inspect a composited preview, apply revisions on the same project, and export only when requested. Verify the actual rendered result; never invent a preview or claim an unfinished job succeeded.';
const instructions='FRAME is a remote video workspace, independent of any particular AI host. Use the explicit project ID on each call. Open frame_studio for visual review; do not claim the app appeared unless the host confirms it. Render jobs are polled with frame_render_status; frame_events is a FRAME-specific replay tool. Do not expose credentials, request arbitrary server paths, or claim unsupported native extensions.';
const result=(text,structuredContent,_meta)=>({content:[{type:'text',text}],...(structuredContent?{structuredContent}:{}),...(_meta?{_meta}:{})});
const bad=message=>({...result(message),isError:true});
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const safeId=(v,re)=>typeof v==='string'&&re.test(v);
const projectId=v=>safeId(v,/^p_[a-z0-9]+$/);
const uuid=v=>safeId(v,/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const atomic=(file,value)=>{const temp=file+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600});fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}};
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const textOf=r=>(r.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
const checked=(r)=>{assert(r&&!r.isError,'FRAME operation failed');return r;};

export function createRemoteStudio({root,token,callEngine,readProject,appHtml,resizeImage,origins=[]}){
 assert(path.isAbsolute(root),'An absolute isolated workspace path is required');
 assert(typeof token==='string'&&token.length>=32,'A random token of at least 32 characters is required');
 const dirs=Object.fromEntries(['media','jobs','exports'].map(x=>[x,path.join(root,x)]));
 for(const d of Object.values(dirs))fs.mkdirSync(d,{recursive:true,mode:0o700});
 const jobFile=id=>path.join(dirs.jobs,id+'.json');
 const getProject=id=>{assert(projectId(id),'Invalid project ID');const p=readProject(id);assert(p&&p.id===id,'Project not found');return p;};
 const snapshot=p=>({project_id:p.id,name:p.name,width:p.width,height:p.height,version:p.version,assets:Object.values(p.assets||{}).map(a=>({id:a.id,name:a.name,kind:a.kind,duration:a.duration})),clips:(p.clips||[]).map(c=>({id:c.id,asset:c.asset,kind:c.kind,track:c.track,start:c.start,in:c.in,out:c.out,speed:c.speed||1}))});
 const projectResult=p=>{const studio=snapshot(p);const summary={project_id:p.id,version:p.version,assets:studio.assets.slice(0,100).map(({id,kind,duration})=>({id,kind,duration})),clips:studio.clips.slice(0,100).map(({id,asset,track,start,in:source_in,out:source_out})=>({id,asset,track,start,source_in,source_out})),truncated:studio.assets.length>100||studio.clips.length>100};return result('FRAME project '+p.id+'; '+studio.assets.length+' assets, '+studio.clips.length+' clips. IDs and source ranges: '+JSON.stringify(summary),summary,{studio});};
 const getJob=id=>{assert(uuid(id),'Invalid job ID');assert(fs.existsSync(jobFile(id)),'Job not found');return read(jobFile(id));};
 // Restart recovery is explicit; never silently replay a possibly completed render.
 for(const name of fs.readdirSync(dirs.jobs)){if(!/^[0-9a-f-]+\.json$/.test(name))continue;const file=path.join(dirs.jobs,name),j=read(file);if(['queued','working'].includes(j.status))atomic(file,{...j,status:'interrupted'});}
 let renderQueue=Promise.resolve();
 async function toolCall(name,a){
  try{
   const def=TOOLS.find(t=>t.name===name);
   assert(def,'Unknown tool');
   assert(a&&typeof a==='object'&&!Array.isArray(a),'Arguments must be an object');
   assert(Object.keys(a).every(k=>Object.hasOwn(def.inputSchema.properties,k)),'Unexpected arguments');
   for(const k of def.inputSchema.required)assert(Object.hasOwn(a,k),'Missing '+k);
   for(const [k,v] of Object.entries(a)){const s=def.inputSchema.properties[k];assert(s.type==='string'?typeof v==='string':s.type==='integer'?Number.isSafeInteger(v):Number.isFinite(v),'Invalid '+k);if(s.enum)assert(s.enum.includes(v),'Invalid '+k);if(s.minimum!==undefined)assert(v>=s.minimum&&v<=s.maximum,'Invalid '+k);}
   const p=a.project_id!==undefined?getProject(a.project_id):null;
   switch(name){
    case 'frame_create_project':{
     assert(a.name.trim()&&a.name.length<=100,'Invalid name');
     const r=checked(await callEngine('frame_start',{name:a.name,aspect:a.aspect||'9:16'}));
     const id=textOf(r).match(/\((p_[a-z0-9]+)\)/)?.[1];assert(id,'Engine returned no project ID');return projectResult(getProject(id));
    }
    case 'frame_import_media':{
     assert(uuid(a.media_id),'Invalid media handle');
     const file=path.join(dirs.media,a.media_id+'.mp4');assert(fs.existsSync(file),'Media not staged');
     const imported=checked(await callEngine('frame_import',{project_id:p.id,paths:[file],prepare:false,decide:false}));assert(!textOf(imported).includes('✗'),'Media import reported failure');
     const fresh=getProject(p.id);assert(Object.values(fresh.assets||{}).some(x=>x.path===file),'Import did not register the staged media');return projectResult(fresh);
    }
    case 'frame_add_clip':{
     assert(safeId(a.asset_id,/^a[0-9]+$/)&&p.assets[a.asset_id]?.kind==='video','Unknown video asset');
     checked(await callEngine('frame_edit',{project_id:p.id,ops:[{op:'add_clip',asset:a.asset_id}],fast:true}));
     const fresh=getProject(p.id);assert(fresh.clips.length>p.clips.length,'Clip not added');return projectResult(fresh);
    }
    case 'frame_trim_clip':{
     const c=p.clips.find(x=>x.id===a.clip_id);assert(c&&c.kind==='video','Unknown footage clip');
     assert(a.seconds>0&&a.seconds<=(c.out-c.in-0.1)/(c.speed||1),'Trim outside clip bounds');
     checked(await callEngine('frame_edit',{project_id:p.id,ops:[{op:'trim_clip',id:c.id,edge:'end',by:a.seconds}],fast:true}));
     const fresh=getProject(p.id);assert(fresh.clips.find(x=>x.id===c.id)?.out<c.out,'Trim not applied');return projectResult(fresh);
    }
    case 'frame_studio':case 'frame_project_state':return projectResult(p);
    case 'frame_preview':{
     const duration=Math.max(0,...p.clips.map(c=>c.start+(c.out-c.in)/(c.speed||1)));
     assert(a.time>=0&&a.time<duration,'Preview time outside timeline');
     const r=checked(await callEngine('frame_view',{project_id:p.id,t:a.time}));
     const image=r.content.find(c=>c.type==='image'&&c.mimeType==='image/jpeg');assert(image,'No real preview image returned');
     const thumb=await resizeImage(image.data);
     return {content:[{type:'text',text:'Composited frame at '+a.time+' seconds.'},{type:'image',mimeType:'image/jpeg',data:thumb}],_meta:{preview:{mimeType:'image/jpeg',data:image.data}}};
    }
    case 'frame_render_start':{
     assert(p.clips.length,'Timeline is empty');
     const id=randomUUID(),job={id,project_id:p.id,status:'queued',quality:a.quality||'draft',created_at:Date.now()};
     const dir=path.join(dirs.exports,id);fs.mkdirSync(dir,{mode:0o700});atomic(jobFile(id),job);
     const run=async()=>{try{atomic(jobFile(id),{...job,status:'working'});const r=checked(await callEngine('frame_render',{project_id:p.id,quality:job.quality,output_dir:dir}));
       const files=fs.readdirSync(dir).filter(f=>f.endsWith('.mp4'));assert(files.length===1&&fs.statSync(path.join(dir,files[0])).size>0&&/Rendered:/.test(textOf(r)),'No verified render file');
       atomic(jobFile(id),{...job,status:'completed',export_path:'/exports/'+id,filename:files[0],bytes:fs.statSync(path.join(dir,files[0])).size});
      }catch{atomic(jobFile(id),{...job,status:'failed',error:'Render failed or output could not be verified'});}};
     renderQueue=renderQueue.then(run,run);return result('Render queued. Poll frame_render_status.',{job_id:id,status:'queued'});
    }
    case 'frame_render_status':{const {filename,...j}=getJob(a.job_id);return result('Render '+j.status,j);}
    case 'frame_events':{const r=checked(await callEngine('frame_events',{project_id:p.id,...(a.cursor===undefined?{}:{cursor:a.cursor}),...(a.limit===undefined?{}:{limit:a.limit})}));const data=JSON.parse(textOf(r));return result('Project event page: '+data.events.length+' events.',data);}
    case 'frame_read_skill':return result(RECIPE,{id:'short-form',version:1,uri:SKILL});
   }
  }catch(e){return bad(e.message);}
 }
 const caps={tools:{},resources:{},prompts:{},extensions:{'io.modelcontextprotocol/ui':{}}};
 const resources=[{uri:URI,name:'FRAME Studio',mimeType:'text/html;profile=mcp-app'},{uri:SKILL,name:'Short-form editing recipe v1',mimeType:'text/markdown'}];
 async function rpc(m){
  const a=m.params||{};
  switch(m.method){
   case 'initialize':return {protocolVersion:LEGACY.includes(a.protocolVersion)?a.protocolVersion:LEGACY[0],capabilities:caps,serverInfo:INFO,instructions};
   case 'server/discover':return {supportedVersions:[MODERN,...LEGACY],capabilities:caps,_meta:{'io.modelcontextprotocol/serverInfo':INFO},instructions,ttlMs:0,cacheScope:'private'};
   case 'ping':return {};
   case 'tools/list':return {tools:TOOLS,ttlMs:0,cacheScope:'private'};
   case 'tools/call':return toolCall(a.name,a.arguments||{});
   case 'resources/list':return {resources,ttlMs:0,cacheScope:'private'};
   case 'resources/templates/list':return {resourceTemplates:[]};
   case 'resources/read':if(a.uri===URI)return {contents:[{uri:URI,mimeType:'text/html;profile=mcp-app',text:appHtml}]};if(a.uri===SKILL)return {contents:[{uri:SKILL,mimeType:'text/markdown',text:RECIPE}]};break;
   case 'prompts/list':return {prompts:[{name:'frame_short_form_edit',description:'Reusable short-form edit workflow v1'}]};
   case 'prompts/get':if(a.name==='frame_short_form_edit')return {messages:[{role:'user',content:{type:'text',text:RECIPE}}]};break;
  }
  throw Object.assign(Error('Method or resource not found'),{rpcCode:-32601});
 }
 const authenticated=req=>{const supplied=Buffer.from(req.headers.authorization||''),wanted=Buffer.from('Bearer '+token);return supplied.length===wanted.length&&timingSafeEqual(supplied,wanted);};
 const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
 const body=async(req,max)=>{const chunks=[];let n=0;for await(const c of req){n+=c.length;if(n>max)throw Object.assign(Error('Request too large'),{httpCode:413});chunks.push(c);}return Buffer.concat(chunks);};
 const server=http.createServer(async(req,res)=>{
  try{
   if(req.headers.origin&&!origins.includes(req.headers.origin))return json(res,403,{error:'Origin not allowed'});
   if(!authenticated(req))return json(res,401,{error:'Authentication required'});
   if(req.method==='POST'&&req.url==='/media'){
    if(req.headers['content-type']!=='video/mp4')return json(res,415,{error:'MP4 required'});
    const bytes=await body(req,64*1024*1024);assert(bytes.length>=12&&bytes.subarray(4,8).toString()==='ftyp','Invalid MP4 header');
    const id=randomUUID();fs.writeFileSync(path.join(dirs.media,id+'.mp4'),bytes,{flag:'wx',mode:0o600});return json(res,201,{media_id:id});
   }
   if(req.method==='GET'&&req.url?.startsWith('/exports/')){
    const j=getJob(req.url.slice(9));assert(j.status==='completed','Export not complete');
    const file=path.join(dirs.exports,j.id,path.basename(j.filename));const stat=fs.statSync(file);
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':stat.size,'Content-Disposition':'attachment; filename="frame.mp4"','Cache-Control':'no-store'});const stream=fs.createReadStream(file);stream.on('error',()=>res.destroy());stream.pipe(res);return;
   }
   if(req.url!=='/mcp')return json(res,404,{error:'Not found'});
   if(req.method!=='POST'){res.writeHead(405,{Allow:'POST'});return res.end();}
   let m;try{m=JSON.parse(await body(req,256*1024));}catch(e){return json(res,e.httpCode||400,{error:'Invalid or oversized JSON'});}
   if(!m||Array.isArray(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string')return json(res,400,{error:'Invalid JSON-RPC'});
   const err=(status,code,message,data)=>json(res,status,{jsonrpc:'2.0',id:m.id??null,error:{code,message,...(data?{data}:{})}});
   const header=req.headers['mcp-protocol-version'],meta=m.params?._meta?.['io.modelcontextprotocol/protocolVersion'];
   const modern=meta!==undefined||header===MODERN||m.method==='server/discover';
   if(modern){
    if(!meta||header!==meta||req.headers['mcp-method']!==m.method)return err(400,-32020,'Header mismatch');
    if(meta!==MODERN)return err(400,-32022,'Unsupported protocol version',{supported:[MODERN,...LEGACY],requested:meta});
    const name=m.method==='resources/read'?m.params?.uri:m.params?.name;
    if(['tools/call','resources/read','prompts/get'].includes(m.method)&&req.headers['mcp-name']!==name)return err(400,-32020,'Header mismatch');
   }else if(header&&!LEGACY.includes(header))return err(400,-32022,'Unsupported protocol version',{supported:[MODERN,...LEGACY],requested:header});
   if(m.id===undefined){if(!modern&&m.method==='notifications/initialized'){res.writeHead(202);return res.end();}return err(400,-32600,'Invalid request');}
   try{const value=await rpc(m);return json(res,200,{jsonrpc:'2.0',id:m.id,result:modern?{...value,resultType:'complete',_meta:{...value._meta,'io.modelcontextprotocol/serverInfo':INFO}}:value});}catch(e){return err(modern?404:200,e.rpcCode||-32603,e.message);}
  }catch(e){if(!res.headersSent)json(res,e.httpCode||400,{error:e.message});else res.destroy();}
 });
 return server;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const root=process.env.FRAME_REMOTE_ROOT,home=process.env.FRAME_HOME;
 assert(root&&home&&path.resolve(home)===path.join(path.resolve(root),'engine'),'FRAME_HOME must be the isolated remote root/engine');
 assert(process.env.FRAME_NO_OPEN==='1'&&process.env.FRAME_DECISIONS==='off','Set FRAME_NO_OPEN=1 and FRAME_DECISIONS=off');
 const {call,ensureDaemon}=await import('./mcp.js');
 const {spawnSync}=await import('node:child_process');
 const resizeImage=async data=>{const r=spawnSync('ffmpeg',['-v','error','-i','pipe:0','-vf','scale=256:256:force_original_aspect_ratio=decrease','-frames:v','1','-f','image2pipe','-vcodec','mjpeg','pipe:1'],{input:Buffer.from(data,'base64'),maxBuffer:2*1024*1024});assert(r.status===0&&r.stdout.length,'Thumbnail conversion failed');return r.stdout.toString('base64');};
 const appHtml=fs.readFileSync(new URL('../ui/remote-studio.html',import.meta.url),'utf8');
 const server=createRemoteStudio({root,token:process.env.FRAME_REMOTE_TOKEN,callEngine:call,readProject:id=>read(path.join(home,'projects',id,'project.json')),appHtml,resizeImage,origins:(process.env.FRAME_REMOTE_ORIGINS||'').split(',').filter(Boolean)});
 await ensureDaemon();
 server.listen(Number(process.env.FRAME_REMOTE_PORT||4777),process.env.FRAME_REMOTE_HOST||'127.0.0.1');
}
