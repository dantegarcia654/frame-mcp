// Per-user background service. The release pointer changes; the projects/OAuth/skills directory does not.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
const i=process.argv.indexOf('--root'),root=path.resolve(process.argv[i+1]||'');
if(i<0||!root)throw new Error('--root is required');
const config=JSON.parse(fs.readFileSync(path.join(root,'service.json'),'utf8'));
let child=null,current='',stopping=false,changing=false;
async function stop(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await Promise.race([new Promise(r=>c.once('exit',r)),new Promise(r=>setTimeout(()=>{c.kill('SIGKILL');r()},5000))]);}
async function reconcile(){if(stopping||changing)return;changing=true;try{
 const release=fs.realpathSync(path.join(root,'current'));
 if(release===current&&child)return;
 await stop();current=release;
 const args=[path.join(release,'bin/frame.js'),'remote','--root',root,'--public-url',config.publicUrl,'--port',String(config.port),'--engine-port',String(config.enginePort)];
 const c=spawn(process.execPath,args,{stdio:'inherit',env:{...process.env,FRAME_NO_OPEN:'1',FRAME_RELEASE_ID:JSON.parse(fs.readFileSync(path.join(release,'release.json'))).commit}});child=c;
 c.on('error',e=>{console.error(e.message);if(child===c)child=null});c.on('exit',code=>{if(child===c){child=null;console.error('FRAME stopped ('+code+'); retrying.')}});
}catch(e){console.error(e.message)}finally{changing=false;}}
const timer=setInterval(reconcile,2000);reconcile();
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{stopping=true;clearInterval(timer);await stop();process.exit()});
