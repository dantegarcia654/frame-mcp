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
