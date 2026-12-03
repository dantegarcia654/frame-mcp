// The same slash-command controls in the local editor and the ChatGPT studio.
export function mountWorkflows({post,getProject,getSelected,toast,hostPlanning}){
 const bar=document.createElement('div');bar.id='workflowControls';bar.innerHTML='<select aria-label="Editing skill"><option>/cut_deadspace</option></select><button type="button">Run skill</button><button type="button">Save sequence as skill</button>';
 document.querySelector('#tlbar').prepend(bar);
 const select=bar.querySelector('select');let list=[];
 async function refresh(){const r=await post({action:'workflow_list'});list=r?.workflows||[];select.replaceChildren(...list.map(w=>{const o=document.createElement('option');o.value=w.name;o.textContent='/'+w.name+' · v'+w.version;o.title=w.description;return o;}));}
 bar.querySelector('button').onclick=async()=>{const p=getProject();if(!p)return;const r=await post({action:'workflow_run',name:select.value,selected:getSelected()});if(!r?.error)toast('Skill applied. Undo restores the sequence.');};
 bar.querySelectorAll('button')[1].onclick=()=>{
 const c=getProject()?.clips.find(c=>c.id===getSelected());const hasStyle=c&&['text','video','image','effect'].includes(c.kind);
 const dialog=document.createElement('dialog');dialog.className='workflowDialog';dialog.innerHTML='<form><h2>Save editing skill</h2><label>Slash command<input name="name" required pattern="[a-z][a-z0-9_]{1,47}" placeholder="my_caption_style"></label><label>When to use it<textarea name="description" required maxlength="500" placeholder="My usual captions for talking-head reels"></textarea></label><label><input type="checkbox" name="assemble"> Assemble imported footage</label><label><input type="checkbox" name="cut"> Cut measured dead space</label><label>Pacing<select name="pacing"><option>tight</option><option>natural</option><option>aggressive</option></select></label><label><input type="checkbox" name="clicks"> Mouse clicks at cuts</label><label><input type="checkbox" name="include" checked> Include selected style</label><p>Saved privately in FRAME, with a version and undo support. Runs your chosen steps on future edits.</p><button type="button">Cancel</button><button type="button" class="solid">Save skill</button></form>';
 if(!hasStyle){dialog.querySelector('[name=include]').checked=false;dialog.querySelector('[name=include]').disabled=true;dialog.querySelector('[name=assemble]').checked=true;dialog.querySelector('[name=cut]').checked=true;}
 dialog.querySelector('button').onclick=()=>{dialog.close();dialog.remove();};
 const save=async e=>{e.preventDefault();if(!dialog.querySelector('form').reportValidity())return;const data=new FormData(dialog.querySelector('form')),name=data.get('name');const step=!hasStyle?null:c.kind==='text'?{type:'caption_style',style:Object.fromEntries(Object.entries(c.text).filter(([k])=>k!=='content'))}:c.kind==='effect'?{type:'effect',effect:c.effect.type,params:c.effect.params,duration:(c.out-c.in)/(c.speed||1)}:{type:'picture_style',style:Object.fromEntries(['fit','scale','x','y','opacity','volume','muted','grade','fadeIn','fadeOut'].filter(k=>c[k]!=null).map(k=>[k,c[k]]))};
 const previous=list.find(w=>w.name===name);const r=await post({action:'workflow_save',workflow:{name,description:data.get('description'),instructions:data.get('description'),steps:[...(data.has('assemble')?[{type:'assemble'}]:[]),...(data.has('cut')?[{type:'cut_deadspace',style:data.get('pacing')}]:[]),...(data.has('include')&&step?[step]:[]),...(data.has('clicks')?[{type:'click_on_cuts',sound:'mouse_click',volume:.5}]:[])]},expected_version:previous?.version||0});if(r?.error)return;dialog.close();dialog.remove();await refresh();select.value=name;toast('Saved /'+name);};dialog.querySelector('form').onsubmit=save;dialog.querySelector('button.solid').onclick=save;
 document.body.append(dialog);dialog.showModal();};
 if(getProject())refresh();document.addEventListener('frame-project-ready',refresh);
 if (hostPlanning) mountPlanning({ bar, post, getProject, toast });
}

function mountPlanning({ bar, post, getProject, toast }) {
 const open = document.createElement('button');
 open.type = 'button';
 open.textContent = 'Plan in chat';
 open.hidden = true;
 bar.append(open);
 let skills = [];
 async function refresh() {
   const result = await post({ action: 'planning_list' });
   skills = result?.skills || [];
   open.hidden = !skills.length;
 }
 if (getProject()) refresh();
 document.addEventListener('frame-project-ready', refresh);

 open.onclick = () => {
   const project = getProject();
   if (!project || !skills.length) return;
   const dialog = document.createElement('dialog');
   dialog.className = 'workflowDialog';
   dialog.setAttribute('aria-labelledby', 'planningTitle');
   dialog.innerHTML = '<h2 id="planningTitle">Plan in chat</h2><label>Planning skill<select></select></label><p class="skillDescription"></p><p role="status"></p><button type="button">Cancel</button> <button type="button" class="solid">Request draft</button>';
   const select = dialog.querySelector('select');
   const submit = dialog.querySelector('.solid');
   const choices = new Map(skills.map(skill => [skill.name, skill]));
   for (const skill of choices.values()) {
     select.add(new Option(`${skill.name} · v${skill.version}`, skill.name));
   }
   const describe = () => { dialog.querySelector('.skillDescription').textContent = choices.get(select.value).description; };
   select.onchange = describe;
   describe();
   dialog.querySelector('[type=button]').onclick = () => dialog.close();
   dialog.addEventListener('close', () => dialog.remove(), { once: true });
   submit.onclick = async () => {
     submit.disabled = true;
     const status = dialog.querySelector('[role=status]');
     status.textContent = '';
     const result = await post({ action: 'planning_draft', projectId: project.id, skill: choices.get(select.value) });
     submit.disabled = false;
     if (result?.ok) {
       dialog.close();
       toast('Draft requested in chat');
     } else status.textContent = result?.error || 'The draft request could not be sent.';
   };
   document.body.append(dialog);
   dialog.showModal();
 };
}
