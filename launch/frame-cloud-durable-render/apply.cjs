const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(process.argv[2]||'/app'),here=__dirname;
const read=name=>JSON.parse(fs.readFileSync(path.join(here,name),'utf8'));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const before=read('baseline-sha256.json'),after=read('target-sha256.json'),changes=read('patches.json');
const outputs=new Map();
for(const [name,expected] of Object.entries(before))if(hash(fs.readFileSync(path.join(root,name)))!==expected)throw new Error('Runtime changed; export and rebase before applying: '+name);
for(const change of changes){
  const original=fs.readFileSync(path.join(root,change.path),'utf8').match(/[^\n]*\n|[^\n]+$/g)||[];let cursor=0,out=[];
  for(const h of change.hunks){if(h.start<cursor||h.start+h.deleteCount>original.length)throw new Error('Invalid patch hunk.');out.push(...original.slice(cursor,h.start),...h.lines);cursor=h.start+h.deleteCount;}
  out.push(...original.slice(cursor));outputs.set(change.path,Buffer.from(out.join('')));
}
for(const name of Object.keys(after))if(!outputs.has(name))outputs.set(name,fs.readFileSync(path.join(here,'payload',name)));
// Verify every output before any write; the patch never edits account data.
for(const [name,bytes] of outputs)if(hash(bytes)!==after[name])throw new Error('Patched source checksum mismatch: '+name);
for(const [name,bytes] of outputs){const file=path.join(root,name),tmp=file+'.durable-render.tmp';fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(tmp,bytes);fs.renameSync(tmp,file);}
console.log('Applied verified durable export runtime 1.7.0-hosted.21.');
