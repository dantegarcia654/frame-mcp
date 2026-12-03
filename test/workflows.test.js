import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorkflows,workflowOps,timelineRevision} from '../src/workflows.js';
import {createSkills} from '../src/remote-skills.js';
import {newProject,applyOp,projectDuration} from '../src/project.js';

test('personal sequences survive reload with versions, instructions, and private Skill packages',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frame-skills-'));
 try{const store=createWorkflows({dir});const first=store.save({name:'my_opening',description:'My usual start',instructions:'Keep deliberate beats.',steps:[{type:'assemble'},{type:'cut_deadspace',style:'natural'},{type:'caption_style',style:{size:.05,y:.7}}]},0);
 assert.equal(first.version,1);assert.throws(()=>store.save(first,0),/changed/);
 assert.equal(createWorkflows({dir}).read('my_opening').instructions,'Keep deliberate beats.');
 const second=store.save({...first,steps:[{type:'assemble'}]},1);assert.equal(second.version,2);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'my_opening','versions','1.json'))).steps.length,3);
 assert.match(fs.readFileSync(path.join(dir,'skills','my-opening','SKILL.md'),'utf8'),/frame_run_workflow/);
 const skillView=createSkills({dirs:[new URL('../skills',import.meta.url).pathname,path.join(dir,'skills')]});
 assert.match(skillView.readByName('cut-deadspace').text,/version: "1"/);
 store.save({name:'cut_deadspace',description:'My personal pacing',steps:[{type:'assemble'},{type:'cut_deadspace',style:'natural'}]},1);
 skillView.reload();assert.match(skillView.readByName('cut-deadspace').text,/version: "2"/,'the owner definition overrides the bundled default');
 assert.match(skillView.readByName('cut-deadspace').text,/My personal pacing/);
 assert.throws(()=>store.save({name:'../escape',description:'no',steps:[{type:'assemble'}]},0),/command name/);
 assert.throws(()=>store.save({name:'shell_command',description:'no',steps:[{type:'exec',command:'anything'}]},0),/Unsupported/);
 assert.throws(()=>store.save({name:'bad_style',description:'no',steps:[{type:'caption_style',style:{file:'/private'}}]},0),/unsupported/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('dead-space sequence is ordered, measured, preserves soft words and retains an existing edit',()=>{
 const p=newProject({name:'Pacing',width:1080,height:1920,fps:30});
 p.assets.a1={id:'a1',name:'speech',kind:'video',duration:6,hasAudio:true,path:'/fixture.mp4',transcript:{words:[{text:'soft word',start:2.5,end:2.9}]}};
 const w={steps:[{type:'assemble'},{type:'cut_deadspace',style:'tight'}]};
 // Two speech regions with a long measured pause. The timed soft word protects the first pause.
 const env={rate:100,rms:Array.from({length:600},(_,i)=>i<100||i>=400?.2:.000001),peak:Array(600).fill(.2)};
 const ops=workflowOps(w,p);assert.equal(ops[0].op,'add_clip');for(const op of ops)applyOp(p,op,{loadEnv:()=>env});
 assert.equal(projectDuration(p),6,'a soft word inside the low-level region prevents that cut');
 delete p.assets.a1.transcript;
 applyOp(p,{op:'remove_silences',track:'V1',style:'tight'},{loadEnv:()=>env});
 assert.ok(projectDuration(p)<4,'measured dead space is removed when no timed speech overlaps');
 assert.ok(!workflowOps({steps:[{type:'assemble'}]},p).length,'an existing cut is preserved');
 const a=timelineRevision(p);p.version+=1;assert.equal(timelineRevision(p),a,'activity updates do not invalidate edits');p.clips[0].out-=.1;assert.notEqual(timelineRevision(p),a);
});

test('dead-space cutting retains an entirely silent screen recording',()=>{
 const p=newProject({name:'Silent demo'});p.assets.a1={id:'a1',name:'screen recording',kind:'video',duration:3,hasAudio:true};applyOp(p,{op:'add_clip',asset:'a1'});
 const env={rate:100,rms:Array(300).fill(0),peak:Array(300).fill(0)};applyOp(p,{op:'remove_silences',track:'V1'},{loadEnv:()=>env});assert.equal(projectDuration(p),3);assert.equal(p.clips.length,1);
});

test('click pass synchronizes only its own sounds and ignores overlays, gaps and outer edges',()=>{
 const p=newProject({name:'Clicks'});p.magnetic=false;
 p.assets.v={id:'v',kind:'video',duration:8};p.assets.click={id:'click',kind:'audio',duration:.08};
 for(const start of [0,1,3])applyOp(p,{op:'add_clip',asset:'v',track:'V1',start,in:0,out:1});
 applyOp(p,{op:'add_clip',asset:'v',track:'V2',start:.5,in:0,out:1});
 applyOp(p,{op:'add_text',text:'Not a cut',start:.5,duration:.5});
 applyOp(p,{op:'add_clip',asset:'click',track:'A3',start:1});
 const manual=p.clips.at(-1).id,w={steps:[{type:'click_on_cuts'}]},sounds={'"mouse_click"':'click'};
 const run=()=>{for(const op of workflowOps(w,p,{sounds}))applyOp(p,op);};
 run();let clicks=p.clips.filter(c=>c.automation);assert.equal(clicks.length,1);assert.equal(clicks[0].start,1);assert.equal(clicks[0].volume,.5);
 const rev=timelineRevision(p),id=clicks[0].id;run();assert.equal(timelineRevision(p),rev,'reruns preserve IDs and avoid stacking');
 p.clips.find(c=>c.track==='V1'&&c.start===0).out=1.5;p.clips.find(c=>c.track==='V1'&&c.start===1).start=1.5;
 run();assert.equal(p.clips.find(c=>c.id===id).start,1.5,'existing click follows its boundary');
 p.clips=p.clips.filter(c=>c.track!=='V1'||c.start!==1.5);run();assert.ok(!p.clips.some(c=>c.automation));assert.ok(p.clips.some(c=>c.id===manual),'manual audio retained');
});

test('click placement reads cuts produced earlier in the same sequence',()=>{
 const p=newProject({name:'Pace then sound'});p.assets.v={id:'v',kind:'video',duration:6,hasAudio:true};p.assets.click={id:'click',kind:'audio',duration:.08};
 const env={rate:100,rms:Array.from({length:600},(_,i)=>i<100||i>=400?.2:.000001),peak:Array(600).fill(.2)};
 const w={steps:[{type:'assemble'},{type:'cut_deadspace',style:'tight'},{type:'click_on_cuts',volume:.3}]};
 for(const op of workflowOps(w,p,{sounds:{'"mouse_click"':'click'}}))applyOp(p,op,{loadEnv:()=>env});
 const video=p.clips.filter(c=>c.track==='V1'),clicks=p.clips.filter(c=>c.automation);assert.ok(video.length>1);assert.equal(clicks.length,video.length-1);assert.equal(clicks[0].start,video[1].start);assert.equal(clicks[0].volume,.3);
});

test('click skill validates custom sounds and settings before saving',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frame-clicks-'));try{
 const store=createWorkflows({dir});assert.ok(store.list().some(w=>w.name==='click_on_cuts'));
 const w={name:'custom_click',description:'My sound',steps:[{type:'click_on_cuts',sound:{pack:'my-sounds',item:'mouse'},volume:.2,track:'A4'}]};
 assert.equal(store.save(w,0).steps[0].sound.item,'mouse');
 for(const bad of [{volume:-1},{volume:Infinity},{track:'V1'},{sound:{pack:'../escape',item:'mouse'}}])assert.throws(()=>store.save({...w,name:'invalid_click',steps:[{...w.steps[0],...bad}]},0));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
