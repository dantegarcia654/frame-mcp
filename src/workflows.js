import { WORKFLOW_SCHEMA, validateSchema } from './remote-schemas.js';
// Personal, versioned editing skills. JSON steps are data, never executable code.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const NAME=/^[a-z][a-z0-9_]{1,47}$/;
const builtins=['cut-deadspace','click-on-cuts'].map(name=>JSON.parse(fs.readFileSync(new URL(`../skills/${name}/workflow.json`,import.meta.url),'utf8')));
export function timelineRevision(p){return createHash('sha256').update(JSON.stringify([p.width,p.height,p.fps,p.clips,Object.values(p.assets||{}).map(a=>[a.id,a.path,a.duration])])).digest('hex').slice(0,16);}
function validate(w){
 if(!NAME.test(w.name||''))throw new Error('Use a command name such as cut_deadspace (letters, digits, underscores; 2–48 characters).');
 if(typeof w.description!=='string'||!w.description.trim()||w.description.length>500)throw new Error('A description of 1–500 characters is required.');
 if(w.instructions!=null&&(typeof w.instructions!=='string'||w.instructions.length>4000))throw new Error('Instructions must be text, at most 4000 characters.');
 if(!Array.isArray(w.steps)||!w.steps.length||w.steps.length>32)throw new Error('A skill needs 1–32 steps.');
 for(const s of w.steps){
  const keys={assemble:['type'],cut_deadspace:['type','style','keep','min_silence','threshold_db'],caption_style:['type','style','target'],picture_style:['type','style','target'],effect:['type','effect','params','duration'],click_on_cuts:['type','sound','volume','source_track','track']}[s.type];
  if(!keys||Object.keys(s).some(k=>!keys.includes(k)))throw new Error('Unsupported workflow step or property.');
  if(s.type==='cut_deadspace'){if(s.style&&!['natural','tight','aggressive'].includes(s.style))throw new Error('Unknown pacing style.');for(const k of ['keep','min_silence','threshold_db'])if(s[k]!=null&&(!Number.isFinite(s[k])||Math.abs(s[k])>120))throw new Error('Invalid silence settings.');}
  if(['caption_style','picture_style'].includes(s.type)){
   if(!s.style||typeof s.style!=='object'||Array.isArray(s.style))throw new Error('A style object is required.');
   const allowed=s.type==='caption_style'?['size','color','stroke','strokeWidth','bg','weight','x','y','maxWidth','uppercase','font']:['fit','scale','x','y','opacity','volume','muted','grade','fadeIn','fadeOut'];
   if(Object.keys(s.style).some(k=>!allowed.includes(k)))throw new Error('Style contains unsupported properties.');
   if(s.target&&!['all','selected'].includes(s.target))throw new Error('Target must be all or selected.');
  }
  if(s.type==='click_on_cuts'){
   if(s.volume!==undefined&&(!Number.isFinite(s.volume)||s.volume<0||s.volume>2))throw new Error('Click volume must be between 0 and 2.');
   if(s.source_track&&!/^V[1-9][0-9]*$/.test(s.source_track))throw new Error('Click source must be a video track.');
   if(s.track&&!/^A[1-9][0-9]*$/.test(s.track))throw new Error('Clicks must go on an audio track.');
   if(s.sound!==undefined&&s.sound!=='mouse_click'&&(!s.sound||typeof s.sound!=='object'||Object.keys(s.sound).some(k=>!['pack','item'].includes(k))||!['pack','item'].every(k=>/^[a-z0-9][a-z0-9-]{0,63}$/.test(s.sound[k]||''))))throw new Error('Choose mouse_click or a saved audio-pack item {pack,item}.');
  }
  if(s.type==='effect'&&(!/^[a-z][a-z0-9_]*$/.test(s.effect||'')||!(s.duration>0&&s.duration<=300)))throw new Error('An effect needs its type and duration (up to 300 seconds).');
 }
 validateSchema(WORKFLOW_SCHEMA,w,'workflow');
 if(JSON.stringify(w).length>100000)throw new Error('Skill is too large.');
}
export function workflowOps(w,p,{selected,sounds={}}={}){
 const ops=[];let assembled=p.clips.some(c=>c.track==='V1');
 for(const s of w.steps){
  if(s.type==='assemble'&&!assembled){const assets=Object.values(p.assets).filter(a=>a.kind==='video');if(!assets.length)throw new Error('Import footage before running this skill.');for(const a of assets)ops.push({op:'add_clip',asset:a.id,track:'V1'});assembled=true;}
  if(s.type==='cut_deadspace'){if(!assembled)throw new Error('Put footage on V1 before cutting dead space.');ops.push({op:'remove_silences',track:'V1',...Object.fromEntries(Object.entries(s).filter(([k])=>k!=='type'))});}
  if(s.type==='caption_style'||s.type==='picture_style'){
   const clips=p.clips.filter(c=>(s.type==='caption_style'?c.kind==='text':['video','image'].includes(c.kind))&&(s.target!=='selected'||c.id===selected));
   if(!clips.length)throw new Error(s.target==='selected'?'Select the appropriate clip first.':'No matching clips for this style.');
   for(const c of clips)ops.push({op:'update_clip',id:c.id,...(s.type==='caption_style'?{style:s.style}:s.style)});
  }
  if(s.type==='effect')ops.push({op:'add_effect',type:s.effect,params:s.params||{},start:0,duration:s.duration,source:'V1'});
  if(s.type==='click_on_cuts'){const asset=sounds[JSON.stringify(s.sound||'mouse_click')];if(!asset)throw new Error('The click sound must be prepared before running this workflow.');ops.push({op:'click_on_cuts',asset,source_track:s.source_track||'V1',track:s.track||'A3',volume:s.volume??.5});}
  if(s.type==='fit_picture')throw new Error('fit_picture is not supported in saved sequences yet.');
 }
 return ops;
}
export function createWorkflows({dir}){
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const read=name=>{if(!NAME.test(name))throw new Error('Invalid skill name.');const file=path.join(dir,name,'workflow.json');if(fs.existsSync(file)){const w=JSON.parse(fs.readFileSync(file,'utf8'));validate(w);return w;}const builtin=builtins.find(w=>w.name===name);if(builtin)return structuredClone(builtin);throw new Error('Unknown editing skill: '+name);};
 const list=()=>{const names=new Set([...builtins.map(w=>w.name),...fs.readdirSync(dir).filter(n=>NAME.test(n)&&fs.existsSync(path.join(dir,n,'workflow.json')))]);return [...names].map(n=>{const w=read(n);return {...w,command:'/'+w.name,personal:fs.existsSync(path.join(dir,n,'workflow.json'))};});};
 const save=(input,expectedVersion)=>{
  validate(input);let previous;try{previous=read(input.name);}catch(e){if(!e.message.startsWith('Unknown editing skill'))throw e;}
  if((expectedVersion??0)!==(previous?.version??0))throw new Error('This skill changed. Reload its latest version before saving.');
  const w={name:input.name,description:input.description,instructions:input.instructions||'',steps:input.steps,version:(previous?.version||0)+1,updatedAt:new Date().toISOString()};
  const folder=path.join(dir,w.name);fs.mkdirSync(path.join(folder,'versions'),{recursive:true,mode:0o700});
  fs.writeFileSync(path.join(folder,'versions',w.version+'.json'),JSON.stringify(w,null,2),{flag:'wx',mode:0o600});
  const tmp=path.join(folder,randomUUID()+'.tmp');fs.writeFileSync(tmp,JSON.stringify(w,null,2),{mode:0o600});fs.renameSync(tmp,path.join(folder,'workflow.json'));
  const md=`---\nname: ${w.name.replaceAll('_','-')}\ndescription: ${JSON.stringify(w.description)}\nmetadata:\n  version: ${JSON.stringify(String(w.version))}\n---\n# /${w.name}\n\n${w.instructions}\n\nRun frame_run_workflow with name ${JSON.stringify(w.name)}, the current project_id, and its expected_rev. Read the current definition with frame_list_workflows first. The shared engine executes workflow.json, records the version used, and supports undo. Never invent completion.\n`;
  const skillDir=path.join(dir,'skills',w.name.replaceAll('_','-'));fs.mkdirSync(skillDir,{recursive:true,mode:0o700});fs.writeFileSync(path.join(skillDir,'SKILL.md'),md,{mode:0o600});fs.writeFileSync(path.join(skillDir,'workflow.json'),JSON.stringify(w,null,2),{mode:0o600});return w;
 };
 return {list,read,save,dir};
}
