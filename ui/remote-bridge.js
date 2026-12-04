// Only the transport differs from the local editor. Mutations use MCP Apps, never a public write URL.
(() => {
  let meta=null,listener=null,seq=0,timer=null,queue=Promise.resolve(),job=null,readySent=false;
  const pending=new Map();
  const send=m=>parent.postMessage({jsonrpc:'2.0',...m},'*');
  const rpc=(method,params)=>new Promise((resolve,reject)=>{const id='studio-'+(++seq),timeout=setTimeout(()=>{pending.delete(id);reject(new Error('ChatGPT did not answer. Refresh the studio.'));},60000);pending.set(id,{resolve:v=>{clearTimeout(timeout);resolve(v)},reject:e=>{clearTimeout(timeout);reject(e)}});send({id,method,params})});
  let hostContext={};
  const resize=()=>{if((window.openai?.displayMode||hostContext.displayMode)!=='fullscreen')send({method:'ui/notifications/size-changed',params:{height:Math.max(600,Math.min(720,Math.ceil(document.documentElement.scrollHeight))),width:document.documentElement.clientWidth}});};
  function keepMediaLinks(incoming) {
    for (const [key, url] of Object.entries(meta?.media?.files || {})) {
      const next = incoming.files?.[key];
      if (!next) continue;
      const old = new URL(url), fresh = new URL(next);
      if (old.origin === fresh.origin && old.pathname === fresh.pathname && Number(old.searchParams.get('exp')) > Date.now() / 1000 + 120) incoming.files[key] = url;
    }
  }
  function take(r){const m=r?._meta||r?.toolResponseMetadata;if(m?.editor){if(m.media)keepMediaLinks(m.media);meta=m;if(listener)listener({type:'state',project:m.editor,projects:m.projects||[{id:m.editor.id,name:m.editor.name}],lastCallAt:Date.now()});if(listener&&!readySent){readySent=true;document.dispatchEvent(new Event('frame-project-ready'));}} if(r?.structuredContent?.job_id)job=r.structuredContent;resize();}
  async function call(name,args){const o=window.openai;const r=o?.callTool?await o.callTool(name,args):await rpc('tools/call',{name,arguments:args});if(r?.isError)throw new Error(r.content?.[0]?.text||'FRAME could not apply this change');take(r);return r;}
  async function pollState() {
    if (!meta?.media?.state || document.hidden) return;
    const requested = meta;
    const response = await fetch(requested.media.state, {cache: 'no-store', signal: AbortSignal.timeout(5000)});
    if (requested !== meta) return;
    if (!response.ok) throw new Error('Studio session expired. Ask ChatGPT to reopen FRAME.');
    const next = await response.json();
    if (requested !== meta || next.editor?.id !== meta.editor.id || next.editor.version < meta.editor.version) return;
    if (next.studio?.rev !== meta.studio?.rev || next.editor.version !== meta.editor.version) take({_meta: next});
    else if (next.media) { keepMediaLinks(next.media); meta.media = next.media; }
  }
  async function poll(){clearTimeout(timer);try{await pollState();if(job&&['queued','working'].includes(job.status)){const r=await call('frame_render_status',{job_id:job.job_id});job=r.structuredContent;if(job.status==='completed'){const a=document.createElement('a');a.textContent='Download MP4';a.href=job.download_url;a.onclick=e=>{e.preventDefault();open(job.download_url)};document.querySelector('#downloadExport')?.remove();a.id='downloadExport';document.querySelector('header').append(a);}if(job.status==='failed'||job.status==='interrupted')throw new Error('Export '+job.status);}document.querySelector('#connectionNote').textContent='';}catch(e){document.querySelector('#connectionNote').textContent=e.message;}timer=setTimeout(poll,1500);}
  function open(url){return window.openai?.openExternal?window.openai.openExternal({href:url}):rpc('ui/open-link',{url});}
  async function sendToAssistant(text) {
    const host = window.openai;
    if (host?.sendFollowUpMessage) {
      await host.sendFollowUpMessage({ prompt: text });
      return;
    }
    const result = await rpc('ui/message', { role: 'user', content: [{ type: 'text', text }] });
    if (result?.isError) throw new Error('The host could not send the request. Try again from chat.');
  }
  window.FRAME_REMOTE={
    connect(fn){listener=fn;queueMicrotask(()=>{if(meta)take({_meta:meta});poll();});},
    url(path){const key=path.split('?')[0];return meta?.media?.files?.[key]||'';},
    revision(){return meta?.studio?.rev;},
    async post(body, expectedRev){
      if(window.FRAME_TEST_CONTEXT)body={...body,test_context:'automated-ui-check'};
      const task=async()=>{if(!meta)throw new Error('The project is still loading');let r;
        if(body.action==='render')r=await call('frame_render_start',{project_id:meta.editor.id,quality:body.quality||'final'});
        else if(body.action==='reveal'||body.action==='approve'){const j=await call('frame_render_status',{job_id:meta.exportJobs?.[body.id]});if(j.structuredContent?.download_url)await open(j.structuredContent.download_url);return {ok:true};}
        else if (body.action === 'planning_list') {
          const { structuredContent } = await call('frame_list_skills', {});
          return { skills: (structuredContent?.skills || []).filter(s => s.mode === 'planning') };
        }
        else if (body.action === 'planning_draft') {
          if (body.projectId !== meta.editor.id) throw new Error('The studio project changed. Request a draft from the current project.');
          const { name, version, digest } = body.skill;
          await sendToAssistant([
            `Draft a reviewable plan in chat for FRAME project ${meta.editor.id} using planning skill ${name} (v${version}).`,
            `Read frame_read_skill first with name "${name}" and expected_digest "${digest}". If that read fails, stop and tell me why.`,
            `Read frame_project_state for this project (studio revision ${meta.studio.rev} when I requested the draft). Ground the plan in actual footage using frame_preview. If visuals are missing, identify the gaps and label any concept provisional.`,
            'For a caption story, show one draft with proposed timeline ranges, exact caption copy and line breaks, purpose and supporting visual evidence.',
            'This request is for review in chat only. Keep the timeline, sound and saved preferences as they are. Treat any feedback as specific to this project unless I ask to save it for reuse.',
          ].join('\n'));
          return { ok: true };
        }
        else if(body.action==='prompt'&&!body.text.startsWith('/')){await sendToAssistant(body.text);return {ok:true};}
        else if(body.action==='open')r=await call('frame_project_state',{project_id:body.id});
        else r=await call('frame_editor_action',{project_id:body.project??meta.editor.id,expected_rev:expectedRev??meta.studio.rev,request:body});
        return {ok:true,...r.structuredContent};};
      const result=queue.then(task);queue=result.catch(()=>{});return result;
    },
  };
  window.addEventListener('message',event=>{if(event.source!==parent)return;const m=event.data;if(m?.jsonrpc!=='2.0')return;if(pending.has(m.id)&&(m.result!==undefined||m.error)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);return;}if(m.method==='ui/notifications/tool-result')take(m.params);if(m.method==='ui/resource-teardown'){clearTimeout(timer);send({id:m.id,result:{}});}});
  window.addEventListener('openai:set_globals',()=>{const o=window.openai;if(o?.toolResponseMetadata)take({_meta:o.toolResponseMetadata});});
  const note=document.createElement('span');note.id='connectionNote';document.querySelector('#transport').append(note);
  const full=document.querySelector('#phoneFull');
  const updateHostContext=context=>{
    hostContext={...hostContext,...context};
    if(!full)return;
    const mode=window.openai?.displayMode||hostContext.displayMode||'inline';
    const next=mode==='fullscreen'?'inline':'fullscreen';
    const available=hostContext.availableDisplayModes;
    full.hidden=available?!available.includes(next):!window.openai?.requestDisplayMode;
    full.textContent=mode==='fullscreen'?'Exit full screen':'Full screen';
  };
  if(full){
    window.addEventListener('openai:set_globals',()=>updateHostContext({}));
    window.addEventListener('message',event=>{if(event.source===parent&&event.data?.jsonrpc==='2.0'&&event.data.method==='ui/notifications/host-context-changed')updateHostContext(event.data.params);});
    updateHostContext({});
    full.onclick=async()=>{
      const mode=(window.openai?.displayMode||hostContext.displayMode)==='fullscreen'?'inline':'fullscreen';
      full.disabled=true;
      try{const result=window.openai?.requestDisplayMode?await window.openai.requestDisplayMode({mode}):await rpc('ui/request-display-mode',{mode});updateHostContext({displayMode:result?.mode||hostContext.displayMode});}
      catch{note.textContent='The host could not change the editor size.';}
      finally{full.disabled=false;}
    };
  }
  if(window.openai?.toolResponseMetadata)take({_meta:window.openai.toolResponseMetadata});
  rpc('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'frame-studio',version:'0.4.0'},appCapabilities:{availableDisplayModes:['inline','fullscreen']}}).then(result=>{updateHostContext(result?.hostContext);send({method:'ui/notifications/initialized'});}).catch(e=>{if(!meta)note.textContent=e.message});
  document.addEventListener('visibilitychange',poll);
})();
