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
