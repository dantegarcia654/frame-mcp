// Release only committed code. Secrets, projects and personal skills stay outside the release directory.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2),cmd=args[0];
const opt=(key,fallback)=>{const i=args.indexOf('--'+key);return i<0?fallback:args[i+1]};
const root=path.resolve(opt('root',path.join(os.homedir(),'.frame-remote'))),releases=path.join(root,'releases');
function run(bin,a,cwd=repo,extra={}){const r=spawnSync(bin,a,{cwd,encoding:'utf8',...extra});if(r.status!==0)throw new Error(`${bin} ${a[0]} failed:\n${r.stderr||r.stdout}`);return (r.stdout||'').trim();}
function pointer(name,target){const link=path.join(root,name),tmp=link+'.next';try{fs.unlinkSync(tmp)}catch{}fs.symlinkSync(target,tmp);fs.renameSync(tmp,link);}
function config(){return JSON.parse(fs.readFileSync(path.join(root,'service.json'),'utf8'));}
async function health(expected){const c=config();let last;for(let n=0;n<30;n++){try{const r=await fetch(`http://127.0.0.1:${c.port}/.well-known/oauth-authorization-server`,{signal:AbortSignal.timeout(1000)});const j=await r.json();if(j.issuer===c.publicUrl){const live=await(await fetch(`http://127.0.0.1:${c.port}/health`,{signal:AbortSignal.timeout(1000)})).json();if(live.release===expected)return;}}catch(e){last=e;}await new Promise(r=>setTimeout(r,500));}throw new Error('FRAME failed its startup health check'+(last?': '+last.message:''));}
async function main(){
 fs.mkdirSync(releases,{recursive:true,mode:0o700});
 if(cmd==='stage'){
  if(run('git',['status','--porcelain','--untracked-files=normal']))throw new Error('Commit the reviewed source before staging a release.');
  const sha=run('git',['rev-parse','HEAD']),dest=path.join(releases,sha),tmp=dest+'.building';
  if(fs.existsSync(dest)){console.log(dest);return;}
  fs.mkdirSync(tmp,{mode:0o700});
  try{const archive=spawnSync('git',['archive','--format=tar',sha],{cwd:repo,maxBuffer:64*1024*1024});if(archive.status!==0)throw Error('Could not archive commit');
   run('tar',['-xf','-','-C',tmp],repo,{input:archive.stdout});
   const checks=[['--test','test/project-events.test.js','test/remote-auth.test.js','test/remote-studio.test.js','test/workflows.test.js','test/studio-bootstrap.test.js'],['test/smoke.js']];
   for(const a of checks){console.log('Checking '+a.join(' '));run(process.execPath,a,tmp,{stdio:'inherit'});}
   const manifest={commit:sha,version:JSON.parse(fs.readFileSync(path.join(tmp,'package.json'))).version,checkedAt:new Date().toISOString(),checks:checks.map(a=>a.join(' '))};
   fs.writeFileSync(path.join(tmp,'release.json'),JSON.stringify(manifest,null,2));fs.renameSync(tmp,dest);console.log(dest);
  }catch(e){fs.rmSync(tmp,{recursive:true,force:true});throw e;}
 }else if(cmd==='configure'){
  const url=opt('url');if(!url||new URL(url).protocol!=='https:')throw Error('Provide --url with the existing HTTPS MCP origin.');
  if(new URL(url).origin!==url)throw Error('Use an origin without a path or trailing slash.');
  const c={publicUrl:url,port:Number(opt('port',4777)),enginePort:Number(opt('engine-port',4787))};
  if(![c.port,c.enginePort].every(n=>Number.isInteger(n)&&n>1024&&n<65535)||new Set([c.port,c.port+1,c.enginePort]).size!==3)throw Error('Choose distinct valid ports.');
  fs.writeFileSync(path.join(root,'service.json'),JSON.stringify(c,null,2),{mode:0o600});console.log('Service configured. Existing projects, OAuth and skills are preserved.');
 }else if(cmd==='promote'||cmd==='rollback'){
  const target=cmd==='rollback'?fs.realpathSync(path.join(root,'previous')):path.join(releases,opt('commit',run('git',['rev-parse','HEAD'])));
  const manifest=JSON.parse(fs.readFileSync(path.join(target,'release.json')));if(!manifest.checkedAt||!manifest.checks?.length)throw Error('Release has not passed its checks.');
  const old=fs.existsSync(path.join(root,'current'))?fs.realpathSync(path.join(root,'current')):null;
  pointer('current',target);
  try{if(!old){console.log('Release prepared. Run install to start the background service.');return;}await health(manifest.commit);if(old&&old!==target)pointer('previous',old);console.log(`Running ${manifest.version} (${manifest.commit})`);}
  catch(e){if(old)pointer('current',old);throw e;}
 }else if(cmd==='install'){
  if(process.platform!=='darwin')throw Error('This background-service installer currently supports macOS.');config();
  const current=fs.realpathSync(path.join(root,'current'));
  const label=opt('label','com.frame.remote'),dir=path.join(os.homedir(),'Library/LaunchAgents');
  if(!/^com\.frame\.[a-z0-9.-]+$/.test(label))throw Error('Use a com.frame.* service label.');
  fs.mkdirSync(dir,{recursive:true});
  const xml=s=>String(s).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
  const plist=path.join(dir,label+'.plist');
  const log=path.join(root,'service.log');fs.closeSync(fs.openSync(log,'a',0o600));fs.chmodSync(log,0o600);
  const argv=[process.execPath,path.join(current,'scripts/remote-service.mjs'),'--root',root];
  const env={PATH:process.env.PATH||'/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin',HOME:os.homedir()};
  fs.writeFileSync(plist,`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Label</key><string>${xml(label)}</string><key>ProgramArguments</key><array>${argv.map(x=>'<string>'+xml(x)+'</string>').join('')}</array><key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k,v])=>'<key>'+xml(k)+'</key><string>'+xml(v)+'</string>').join('')}</dict><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>StandardOutPath</key><string>${xml(log)}</string><key>StandardErrorPath</key><string>${xml(log)}</string></dict></plist>`,{mode:0o600});
  const domain='gui/'+process.getuid();spawnSync('launchctl',['bootout',domain+'/'+label],{stdio:'ignore'});run('launchctl',['bootstrap',domain,plist]);await health(JSON.parse(fs.readFileSync(path.join(current,'release.json'))).commit);console.log('FRAME background service installed.');
 }else if(cmd==='status'){
  const current=fs.realpathSync(path.join(root,'current'));console.log(fs.readFileSync(path.join(current,'release.json'),'utf8'));await health(JSON.parse(fs.readFileSync(path.join(current,'release.json'))).commit);console.log('Server healthy. Public tunnel must also be running.');
 }else console.log('release-remote stage | configure --url https://... | promote --commit SHA | rollback | install | status [--root DIR]');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
