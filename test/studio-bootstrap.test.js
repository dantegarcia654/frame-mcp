import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('ChatGPT may supply metadata before the shared editor finishes initializing',async()=>{
 const source=fs.readFileSync(new URL('../ui/remote-bridge.js',import.meta.url),'utf8');
 const metadata={editor:{id:'p_fixture',name:'Startup check'},studio:{rev:'fixture'},media:{files:{}}};
 const events=[];
 const node={append(){},textContent:''};
 const document={querySelector:()=>node,createElement:()=>({}),documentElement:{scrollHeight:720,clientWidth:1000},addEventListener(){},dispatchEvent(e){events.push(e)},hidden:false};
 const window={openai:{toolResponseMetadata:metadata},addEventListener(){}};
 vm.runInNewContext(source,{window,document,parent:{postMessage(){}},queueMicrotask,setTimeout:()=>0,clearTimeout(){},Event:class{},URL,console});
 assert.equal(events.length,0,'metadata alone must not announce that the editor is ready');
 let editorInitialized=false,delivered=false;
 window.FRAME_REMOTE.connect(()=>{assert.equal(editorInitialized,true,'state must wait for canvas and inspector declarations');delivered=true;});
 assert.equal(delivered,false,'connect must not synchronously call into a partly initialized editor');
 editorInitialized=true;await Promise.resolve();assert.equal(delivered,true);assert.equal(events.length,1,'skill controls refresh only after the editor accepts its first state');
});

test('ChatGPT follow-up receives a project-scoped draft request without a write call', async () => {
  const source = fs.readFileSync(new URL('../ui/remote-bridge.js', import.meta.url), 'utf8');
  const skill = { name: 'caption-story', version: '1', digest: 'sha256:fixture', mode: 'planning' };
  const calls = [], prompts = [];
  const metadata = { editor: { id: 'p_fixture' }, studio: { rev: 'fixture-rev' }, media: { files: {} } };
  const window = {
    addEventListener() {},
    openai: {
      toolResponseMetadata: metadata,
      async callTool(name) {
        calls.push(name);
        return { structuredContent: { skills: [skill, { name: 'ordinary-skill' }] } };
      },
      async sendFollowUpMessage({ prompt }) { prompts.push(prompt); },
    },
  };
  const node = { append() {} };
  const document = { querySelector: () => node, createElement: () => ({}), documentElement: {}, addEventListener() {} };
  vm.runInNewContext(source, { window, document, parent: { postMessage() {} }, setTimeout: () => 0, clearTimeout() {} });
  const catalog = await window.FRAME_REMOTE.post({ action: 'planning_list' });
  assert.deepEqual(Array.from(catalog.skills), [skill]);
  const request = { action: 'planning_draft', projectId: 'p_fixture', skill };
  await assert.rejects(window.FRAME_REMOTE.post({ ...request, projectId: 'p_other' }), /studio project changed/);
  assert.equal(prompts.length, 0);
  assert.equal((await window.FRAME_REMOTE.post(request)).ok, true);
  assert.deepEqual(calls, ['frame_list_skills']);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /p_fixture.*caption-story \(v1\)/);
  assert.match(prompts[0], /expected_digest "sha256:fixture"/);
  assert.match(prompts[0], /feedback as specific to this project/);
});
