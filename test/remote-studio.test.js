// End-to-end test of the remote studio: real OAuth (DCR + PKCE + one-time code), real MCP over HTTP,
// the real Frame engine, footage from a Frame Inbox library, signed preview video and a verified MP4 export.
// node --test test/remote-studio.test.js   (needs ffmpeg/ffprobe; takes about a minute)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { startRemote } from '../src/remote-run.js';
import { parseFrontmatter } from '../src/remote-skills.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-remote-'));
const PORT = 4811, ENGINE = 4813, REDIRECT = 'http://127.0.0.1:9/callback';
let server, base, codes = [], access, refresh, clientId;

function makeClip(file, color, freq, seconds = 4) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=360x640:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=f=${freq}:d=${seconds}`,
    '-vf', `drawbox=c=${color}@0.5:t=fill`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  assert.equal(r.status, 0, r.stderr?.toString());
}
const probe = (file) => JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { encoding: 'utf8' }).stdout);
const b64url = (b) => b.toString('base64url');

before(async () => {
  // A Frame Inbox library with two ready clips.
  const inbox = path.join(tmp, 'inbox'), rec = path.join(inbox, 'data', 'records'); fs.mkdirSync(rec, { recursive: true });
  for (const [i, [name, label, color, freq, words]] of [['hook.mov', 'demo 01 hook: face reaction', 'red', 440, 'wait it actually works'], ['demo.mov', 'demo 02 working demo: game playing', 'blue', 660, 'tap to flap']].entries()) {
    const file = path.join(inbox, 'data', `${i}.mp4`); makeClip(file, color, freq);
    const id = createHash('sha256').update(name).digest('hex');
    fs.writeFileSync(path.join(rec, `${id}.json`), JSON.stringify({ id, name, path: file, edit_path: file, role: label, status: 'ready', created_at: `2026-12-0${i + 1}T00:00:00Z`,
      info: { kind: 'video', duration: 4, width: 360, height: 640, hasAudio: true }, transcript: { text: words } }));
  }
  fs.writeFileSync(path.join(inbox, 'data', 'editing-index.json'), JSON.stringify({ files: [] }));
  // A private skill with a music track, like the owner's house-style skill.
  const sk = path.join(tmp, 'skills', 'test-music'); fs.mkdirSync(path.join(sk, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(sk, 'SKILL.md'), '---\nname: test-music\ndescription: "Test skill: a music bed"\nmetadata:\n  version: "1"\n---\n# Music\n');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=8', '-c:a', 'aac', path.join(sk, 'assets', 'bed.m4a')]).status, 0);
  for (const [name, version, mode] of [['caption-story', 1, ''], ['test-planner', 2, '  frame-mode: planning\n']]) {
    const dir = path.join(tmp, 'skills', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Test planning package\nmetadata:\n  version: "${version}"\n${mode}---\n# Private fixture instructions\n`);
  }
  const r = await startRemote({ root: path.join(tmp, 'remote'), port: PORT, approvalsPort: PORT + 1, enginePort: ENGINE, tunnel: 'none', inboxDir: inbox, allowLoopbackRedirects: true, skillsDirs: path.join(tmp, 'skills'),
    notify: ({ code }) => codes.push(code), log: () => {}, engineEnv: { FRAME_PROFILES: path.join(tmp, 'profiles'), FRAME_APPROVED_DIR: path.join(tmp, 'approved'), FRAME_INBOX_DIR: path.join(tmp, 'no-inbox') } });
  server = r; base = r.publicUrl;
});
after(() => { server?.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

let rid = 0;
async function mcp(method, params = {}, token = access) {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method, params }) });
  return { status: r.status, headers: r.headers, body: r.status === 200 ? await r.json() : await r.text() };
}
async function tool(name, args = {}) {
  const r = await mcp('tools/call', { name, arguments: args });
  assert.equal(r.status, 200); assert.ok(!r.body.error, JSON.stringify(r.body.error));
  return r.body.result;
}
const okTool = async (name, args) => { const r = await tool(name, args); assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`); return r; };

test('unauthenticated requests are challenged with resource metadata', async () => {
  const r = await mcp('initialize', {}, null);
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /resource_metadata="http:\/\/127\.0\.0\.1:4811\/\.well-known\/oauth-protected-resource"/);
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
  assert.equal(prm.resource, `${base}/mcp`); assert.deepEqual(prm.authorization_servers, [base]);
  const asm = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(asm.code_challenge_methods_supported, ['S256']); assert.ok(asm.registration_endpoint);
  assert.equal((await mcp('initialize', {}, 'fra_' + 'x'.repeat(40))).status, 401);
});

test('OAuth: registration, one-time code, PKCE, token, single-use code', async () => {
  const evil = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['https://evil.example/cb'] }) });
  assert.equal(evil.status, 400);
  const reg = await (await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Test host', redirect_uris: [REDIRECT] }) })).json();
  clientId = reg.client_id; assert.match(clientId, /^frc_/);
  const verifier = b64url(randomBytes(32)), challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st8', scope: 'frame', resource: `${base}/mcp` });
  const page = await (await fetch(`${base}/oauth/authorize?${q}`)).text();
  const request = /name="request" value="([^"]+)"/.exec(page)[1];
  assert.equal(codes.length, 1);
  const approvals = await (await fetch(`http://127.0.0.1:${PORT + 1}/`)).text();
  assert.ok(approvals.includes(codes[0]), 'approvals page shows the code locally');
  // fetch() cannot set Host; use a raw request to prove a DNS-rebinding host is refused.
  const rebinding = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PORT + 1, path: '/', headers: { Host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject));
  assert.equal(rebinding, 403);
  const post = (code) => fetch(`${base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request, code }) });
  const wrong = String((Number(codes[0]) + 1) % 1e6).padStart(6, '0');
  assert.equal((await post(wrong)).status, 400);
  const good = await post(codes[0]);
  assert.equal(good.status, 302);
  const again = await post(codes[0]); // a double-clicked Approve must not strand the host on an "expired" page
  assert.equal(again.status, 302); assert.equal(again.headers.get('location'), good.headers.get('location'));
  const loc = new URL(good.headers.get('location'));
  assert.equal(loc.searchParams.get('state'), 'st8'); assert.equal(loc.searchParams.get('iss'), base);
  const tokenReq = (extra) => fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), redirect_uri: REDIRECT, client_id: clientId, resource: `${base}/mcp`, ...extra }) });
  const badVerifier = await tokenReq({ code_verifier: b64url(randomBytes(32)) });
  assert.equal(badVerifier.status, 400, 'wrong PKCE verifier is refused (and burns the code)');
  // The code is single-use: run the flow again for a fresh one.
  const page2 = await (await fetch(`${base}/oauth/authorize?${q}`)).text();
  const request2 = /name="request" value="([^"]+)"/.exec(page2)[1];
  const good2 = await fetch(`${base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request: request2, code: codes[1] }) });
  const code2 = new URL(good2.headers.get('location')).searchParams.get('code');
  const t = await (await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: `${base}/mcp` }) })).json();
  assert.equal(t.token_type, 'Bearer'); access = t.access_token; refresh = t.refresh_token;
  const reuse = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier }) });
  assert.equal(reuse.status, 400);
});

test('MCP: initialize, annotated tools, widget resource and skills extension', async () => {
  const init = (await mcp('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).body.result;
  assert.equal(init.protocolVersion, '2025-11-25');
  assert.ok(init.capabilities.extensions['io.modelcontextprotocol/skills']); assert.match(init.instructions, /frame_list_footage/);
  assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).status, 202);
  const { tools } = (await mcp('tools/list')).body.result;
  assert.ok(tools.length >= 25);
  for (const t of tools) for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof t.annotations[k], 'boolean', `${t.name}.${k}`);
  assert.equal(tools.find((t) => t.name === 'frame_delete_clip').annotations.destructiveHint, true);
  assert.equal(tools.find((t) => t.name === 'frame_studio')._meta.ui.resourceUri, 'ui://frame/studio/v3.html');
  assert.deepEqual(tools.find(t => t.name === 'frame_list_skills')._meta.ui.visibility, ['model', 'app']);
  const widgetResult = (await mcp('resources/read', { uri: 'ui://frame/studio/v3.html' })).body.result;
  assert.equal(widgetResult.ttlMs, 0, 'ChatGPT requires a resource cache lifetime');
  assert.equal(widgetResult.cacheScope, 'private', 'owner resources must not be shared across clients');
  const widget = widgetResult.contents[0];
  assert.equal(widget.mimeType, 'text/html;profile=mcp-app'); assert.deepEqual(widget._meta.ui.csp.resourceDomains, [base]);
  const skills = (await mcp('skills/list')).body.result;
  const s = skills.skills.find((x) => x.frontmatter.name === 'frame-video-editing'); assert.ok(s);
  const md = s.resources.find((r) => r.uri === 'skill://frame-video-editing/SKILL.md');
  const skillResult = (await mcp('resources/read', { uri: md.uri })).body.result;
  assert.equal(skillResult.ttlMs, 0); assert.equal(skillResult.cacheScope, 'private');
  const text = skillResult.contents[0].text;
  assert.equal(md.digest, 'sha256:' + createHash('sha256').update(Buffer.from(text)).digest('hex'));
  assert.equal(md.size, Buffer.byteLength(text));
  assert.equal(parseFrontmatter(text).frontmatter.name, 'frame-video-editing');
  assert.equal((await mcp('skills/get', { uri: 'skill://nope/SKILL.md' })).body.error.code, -32602);
  const read = await okTool('frame_read_skill', { name: 'frame-video-editing' }); assert.match(read.content[0].text, /Editing video with FRAME/);
});

let project, assets, textClip;
test('edit real library footage: import, cut, caption, live preview video, revise, undo', async () => {
  const lib = await okTool('frame_list_footage', { query: 'flap' });
  assert.equal(lib.structuredContent.matched, 1); assert.ok(!JSON.stringify(lib).includes(tmp), 'no local paths reach the model');
  const all = (await okTool('frame_list_footage')).structuredContent.footage;
  project = (await okTool('frame_create_project', { name: 'Remote test', aspect: '9:16' })).structuredContent.project_id;
  const imp = await okTool('frame_import_footage', { project_id: project, footage_ids: all.map((f) => f.footage_id) });
  assets = imp.structuredContent.imported; assert.equal(assets.length, 2); assert.ok(assets.every((a) => /^a\d+$/.test(a.asset_id)));
  assert.ok(!JSON.stringify(imp.structuredContent).includes(tmp));
  await okTool('frame_add_clip', { project_id: project, asset_id: assets[0].asset_id, source_in: 0, source_out: 1.5, muted: true });
  let r = await okTool('frame_add_clip', { project_id: project, asset_id: assets[1].asset_id, source_in: 1, source_out: 3 });
  assert.equal(r.structuredContent.duration, 3.5);
  r = await okTool('frame_add_text', { project_id: project, text: 'Wait… it WORKS?!', start: 0, duration: 1.5, position: 'top' });
  textClip = r.structuredContent.clips.find((c) => c.kind === 'text').id;
  const bad = await tool('frame_add_clip', { project_id: project, asset_id: 'a99' }); assert.ok(bad.isError);
  const injected = await tool('frame_add_clip', { project_id: project, asset_id: assets[0].asset_id, path: '/etc/passwd' }); assert.ok(injected.isError, 'unknown arguments are rejected');
  const studio = await okTool('frame_studio', { project_id: project });
  assert.ok(studio._meta.studio.clips.length === 3 && studio._meta.media.preview);
  // Compatibility endpoint for older preview consumers.
  const pv = await fetch(studio._meta.media.preview);
  assert.equal(pv.status, 200); assert.equal(pv.headers.get('content-type'), 'video/mp4');
  const pvFile = path.join(tmp, 'preview.mp4'); fs.writeFileSync(pvFile, Buffer.from(await pv.arrayBuffer()));
  const info = probe(pvFile);
  assert.ok(Math.abs(Number(info.format.duration) - 3.5) < 0.2, `preview duration ${info.format.duration}`);
  assert.ok(info.streams.find((s) => s.codec_type === 'video').height <= 640);
  const ranged = await fetch(studio._meta.media.preview, { headers: { Range: 'bytes=0-99' } });
  assert.equal(ranged.status, 206); assert.equal((await ranged.arrayBuffer()).byteLength, 100);
  const tampered = studio._meta.media.preview.replace(/sig=./, (m) => m.slice(0, -1) + (m.endsWith('A') ? 'B' : 'A'));
  assert.equal((await fetch(tampered)).status, 403);
  const state = await (await fetch(studio._meta.media.state)).json(); assert.equal(state.studio.rev, studio._meta.studio.rev);
  // Revisions on the same project.
  const v0 = studio._meta.studio.version, rev0 = studio._meta.studio.rev;
  const clip2 = studio._meta.studio.clips.find((c) => c.kind === 'video' && c.asset === assets[1].asset_id).id;
  r = await okTool('frame_trim_clip', { project_id: project, clip_id: clip2, seconds: 0.5, edge: 'end' });
  assert.equal(r.structuredContent.duration, 3); assert.ok(r.structuredContent.version > v0); assert.notEqual(r.structuredContent.rev, rev0);
  r = await okTool('frame_update_text', { project_id: project, clip_id: textClip, text: 'It actually works' });
  assert.equal(r.structuredContent.clips.find((c) => c.id === textClip).text, 'It actually works');
  r = await okTool('frame_undo', { project_id: project });
  assert.equal(r.structuredContent.clips.find((c) => c.id === textClip).text, 'Wait… it WORKS?!');
  const frames = await okTool('frame_preview', { project_id: project, times: [0.5, 2] });
  assert.equal(frames.content.filter((c) => c.type === 'image').length, 2);
  // Music and a caption that outlast the picture are flagged, then fitted so the export never ends on black.
  const music = (await okTool('frame_import_skill_media', { project_id: project, skill: 'test-music', file: 'assets/bed.m4a' })).structuredContent.imported[0];
  assert.equal((await tool('frame_import_skill_media', { project_id: project, skill: 'test-music', file: 'SKILL.md' })).isError, true, 'only media files can be imported from a skill');
  await okTool('frame_add_clip', { project_id: project, asset_id: music.asset_id, track: 'A1', start: 0, volume: 0.25 });
  r = await okTool('frame_add_text', { project_id: project, text: 'Too long', start: 2.5, duration: 3 });
  assert.ok(r.structuredContent.warnings?.[0]?.includes('past the last picture'), JSON.stringify(r.structuredContent.warnings));
  assert.match((await okTool('frame_render_start', { project_id: project, quality: 'draft' })).content[0].text, /end on black/);
  r = await okTool('frame_fit_to_picture', { project_id: project });
  assert.equal(r.structuredContent.duration, 3); assert.equal(r.structuredContent.warnings, undefined);
  const pv2 = await okTool('frame_preview_video', { project_id: project });
  assert.equal(pv2.structuredContent.rev, r.structuredContent.rev, 'looking at frames does not invalidate the preview');
  assert.equal(pv2._meta.studio.rev, r.structuredContent.rev);
  for (const asset of assets) {
    const source = pv2._meta.media.files[`/media/${project}/${asset.asset_id}`];
    const ranged = await fetch(source, { headers: { Range: 'bytes=0-99' } });
    assert.equal(ranged.status, 206);
    assert.equal((await ranged.arrayBuffer()).byteLength, 100);
  }
});

test('export a verified MP4 and download it through a signed link', async () => {
  const start = await okTool('frame_render_start', { project_id: project, quality: 'final' });
  let s; for (let i = 0; i < 120; i++) { s = (await okTool('frame_render_status', { job_id: start.structuredContent.job_id })).structuredContent; if (!['queued', 'working'].includes(s.status)) break; await new Promise((r) => setTimeout(r, 500)); }
  assert.equal(s.status, 'completed', JSON.stringify(s));
  const dl = await fetch(s.download_url);
  assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /attachment; filename="Remote-test.mp4"/);
  const file = path.join(tmp, 'export.mp4'); fs.writeFileSync(file, Buffer.from(await dl.arrayBuffer()));
  const info = probe(file);
  assert.ok(Math.abs(Number(info.format.duration) - 3) < 0.2, `export duration ${info.format.duration}`);
  assert.equal(info.streams.find((x) => x.codec_type === 'video').height, 1920, 'final export is the 9:16 project canvas');
  assert.ok(info.streams.some((x) => x.codec_type === 'audio'));
  const tail = spawnSync('ffmpeg', ['-v', 'error', '-sseof', '-0.2', '-i', file, '-frames:v', '1', '-vf', 'scale=36:64,format=gray', '-f', 'rawvideo', 'pipe:1']).stdout;
  assert.ok(tail.length && tail.reduce((n, v) => n + v, 0) / tail.length > 20, 'the export does not end on black');
  const events = (await okTool('frame_events', { project_id: project })).structuredContent.events.map((e) => e.type);
  assert.ok(events.includes('asset.imported') && events.includes('render.completed'));
  assert.equal(events.filter((e) => e === 'render.completed').length, 2, 'two exports were made (draft + final); previews are not recorded as exports');
});

test('shared editor: magnetic manual edits, captions, effects, stale-write protection and persistent skills', async () => {
  const id=(await okTool('frame_create_project',{name:'Manual controls',aspect:'9:16'})).structuredContent.project_id;
  const footage=(await okTool('frame_list_footage')).structuredContent.footage;
  const imported=await okTool('frame_import_footage',{project_id:id,footage_ids:footage.map(f=>f.footage_id)});
  const [a,b]=imported.structuredContent.imported;
  await okTool('frame_add_clip',{project_id:id,asset_id:a.asset_id,source_out:1});
  await okTool('frame_add_clip',{project_id:id,asset_id:b.asset_id,source_out:1});
  let state=await okTool('frame_add_text',{project_id:id,text:'Before',start:1,duration:1});
  const video=state._meta.editor.clips.find(c=>c.asset===a.asset_id),caption=state._meta.editor.clips.find(c=>c.kind==='text');
  const oldRev=state._meta.studio.rev;
  const t0=Date.now();
  state=await okTool('frame_editor_action',{project_id:id,expected_rev:oldRev,request:{action:'ops',ops:[{op:'update_clip',id:video.id,out:1.5}]}});
  assert.ok(Date.now()-t0<5000,'manual edits do not wait for a composited video render');
  assert.equal(state._meta.editor.clips.find(c=>c.asset===b.asset_id).start,1.5,'the following section moves magnetically');
  assert.equal(state._meta.editor.clips.find(c=>c.id===caption.id).start,1.5,'captions stay aligned to their section');
  const stale=await tool('frame_editor_action',{project_id:id,expected_rev:oldRev,request:{action:'ops',ops:[{op:'delete_clip',id:video.id}]}});
  assert.equal(stale.isError,true);assert.match(stale.content[0].text,/timeline changed/i);
  state=await okTool('frame_editor_action',{project_id:id,expected_rev:state._meta.studio.rev,request:{action:'ops',ops:[{op:'update_clip',id:caption.id,text:'By hand',style:{size:.06,x:.3,y:.4}},{op:'add_effect',type:'impact_frame',start:0,duration:.2}]}});
  assert.equal(state._meta.editor.clips.find(c=>c.id===caption.id).text.content,'By hand');
  assert.ok(state._meta.editor.clips.some(c=>c.kind==='effect'));
  assert.ok(!JSON.stringify(state._meta).includes(tmp),'the shared editor has no filesystem paths');
  const file=state._meta.media.files[`/media/${id}/${a.asset_id}`];
  assert.equal((await fetch(file,{headers:{Range:'bytes=0-31'}})).status,206);
  assert.equal((await fetch(file.replace('/media/file/','/media/file/evil/'))).status,403,'media signatures bind the complete resource path');
  await okTool('frame_save_workflow',{workflow:{name:'my_captions',description:'My usual caption placement',steps:[{type:'caption_style',style:{size:.04,y:.6}}]},expected_version:0});
  const conflict=await tool('frame_save_workflow',{workflow:{name:'my_captions',description:'Stale overwrite',steps:[{type:'assemble'}]},expected_version:0});assert.equal(conflict.isError,true);
  state=await okTool('frame_run_workflow',{project_id:id,name:'my_captions',expected_rev:state._meta.studio.rev});
  assert.equal(state._meta.editor.clips.find(c=>c.id===caption.id).text.y,.6);
  assert.equal(state._meta.editor.workflowRuns.at(-1).version,1);
  await okTool('frame_undo',{project_id:id});
  const undone=await okTool('frame_project_state',{project_id:id});assert.equal(undone._meta.editor.clips.find(c=>c.id===caption.id).text.y,.4);
  const fresh=(await okTool('frame_list_workflows')).structuredContent.workflows;
  assert.ok(fresh.some(w=>w.name==='cut_deadspace'));assert.ok(fresh.some(w=>w.name==='my_captions'&&w.version===1));
  const ui=(await mcp('resources/read',{uri:'ui://frame/studio/v3.html'})).body.result;
  assert.match(ui.contents[0].text,/function startDrag/,'the MCP app uses the actual local editor');
  assert.match(ui.contents[0].text,/Save sequence as skill/);
  assert.match(ui.contents[0].text, /name=\"clicks\"> Mouse clicks at cuts/, 'sound pass remains opt-in in the shared studio');
});

test('studio planning skills are discoverable, version-pinned and read-only', async () => {
  const id = (await okTool('frame_create_project', { name: 'Planning fixture' })).structuredContent.project_id;
  const before = (await okTool('frame_project_state', { project_id: id })).structuredContent;
  const workflows = (await okTool('frame_list_workflows')).structuredContent;
  const catalog = (await okTool('frame_list_skills')).structuredContent.skills;
  assert.deepEqual(catalog.filter(s => s.mode === 'planning').map(s => [s.name, s.version]), [['caption-story', '1'], ['test-planner', '2']]);
  assert.ok(!JSON.stringify(catalog).includes('Private fixture instructions'));
  const skill = catalog.find(s => s.name === 'caption-story');
  const read = await okTool('frame_read_skill', { name: skill.name, expected_digest: skill.digest });
  assert.equal(read.structuredContent.digest, skill.digest);
  assert.equal(read.structuredContent.version, skill.version);
  assert.match(read.content[0].text, /Private fixture instructions/);
  const changed = await tool('frame_read_skill', { name: skill.name, expected_digest: 'sha256:old' });
  assert.equal(changed.isError, true);
  assert.doesNotMatch(changed.content[0].text, /Private fixture instructions/);
  const run = await tool('frame_run_workflow', { project_id: id, name: 'caption_story', expected_rev: before.rev });
  assert.equal(run.isError, true);
  assert.deepEqual((await okTool('frame_project_state', { project_id: id })).structuredContent, before);
  assert.deepEqual((await okTool('frame_list_workflows')).structuredContent, workflows);
});

test('nested studio plays media and supports desktop and mobile editing', {
  skip: !process.env.FRAME_PLAYWRIGHT, timeout: 60000,
}, async t => {
  const { chromium } = await import(process.env.FRAME_PLAYWRIGHT);
  const id = (await okTool('frame_create_project', { name: 'Nested frame fixture' })).structuredContent.project_id;
  const footage = (await okTool('frame_list_footage')).structuredContent.footage[0].footage_id;
  const asset = (await okTool('frame_import_footage', { project_id: id, footage_ids: [footage] })).structuredContent.imported[0].asset_id;
  await okTool('frame_add_clip', { project_id: id, asset_id: asset, source_in: .5, source_out: 2.5 });
  await okTool('frame_add_clip', { project_id: id, asset_id: asset, source_out: 1 });
  await okTool('frame_add_text', { project_id: id, text: 'Aligned caption', start: 2, duration: 1 });
  const studio = await okTool('frame_preview_video', { project_id: id });
  const before = studio.structuredContent;
  const [first, second, caption] = before.clips;
  const widget = (await mcp('resources/read', { uri: 'ui://frame/studio/v3.html' })).body.result.contents[0].text;

  const host = 'http://127.0.0.1:4819';
  const shell = 'http://127.0.0.1:4820';
  const app = 'http://127.0.0.1:4821';
  // The simulated host uses a loopback media server. Production widgets fetch HTTPS media.
  const browser = await chromium.launch({ executablePath: process.env.FRAME_CHROME, headless: true, args: ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessPermissionPolicy'] });
  try {
    const page = await browser.newPage({ viewport: { width: 430, height: 932 }, hasTouch: true, isMobile: true });
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => t.diagnostic(error.message));
    page.on('console', message => {
      const reason = message.text().match(/(?:blocked by CORS policy:|Permission was denied)[^\n]*/i)?.[0];
      if (reason) t.diagnostic(reason.replace(/https?:\/\/[^\s'"<>]+/g, '[URL]'));
    });
    page.on('requestfailed', request => {
      if (new URL(request.url()).pathname.startsWith('/media/')) t.diagnostic(`Media request failed: ${request.failure()?.errorText}`);
    });
    const drafts = [];
    const edits = [];
    await page.exposeFunction('frameHostRpc', async ({ method, params }) => {
      if (method === 'ui/initialize') {
        assert.deepEqual(params.appCapabilities.availableDisplayModes, ['inline', 'fullscreen']);
        return { hostContext: { displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'] } };
      }
      if (method === 'ui/request-display-mode') return { mode: params.mode };
      if (method === 'ui/message') { drafts.push(params); return {}; }
      if (method === 'tools/call') {
        const result = await tool(params.name, params.arguments);
        if (params.arguments.request?.action === 'ops') edits.push(result);
        return result;
      }
      throw new Error(`Unexpected host method: ${method}`);
    });
    await page.route(host + '/', route => route.fulfill({ contentType: 'text/html', body:
      `<meta name="viewport" content="width=device-width, initial-scale=1"><style>@media(max-width:600px){#shell{inset:0!important;width:100vw!important;height:100vh!important}}</style><iframe id="shell" src="${shell}/" style="position:absolute;left:140px;top:110px;width:920px;height:840px"></iframe>`,
    }));
    await page.route(shell + '/', route => route.fulfill({ contentType: 'text/html', body: `
      <meta name="viewport" content="width=device-width, initial-scale=1"><style>@media(max-width:600px){#studio{inset:0!important;width:100vw!important;height:100vh!important}}</style>
      <iframe id="studio" sandbox="allow-scripts" src="${app}/" style="position:absolute;left:32px;top:48px;width:850px;height:740px"></iframe>
      <script>
        const studio = document.querySelector('iframe');
        addEventListener('message', async ({source, data}) => {
          if (source !== studio.contentWindow || !data?.id) return;
          const result = await frameHostRpc(data);
          source.postMessage({jsonrpc:'2.0', id:data.id, result}, '*');
          if (data.method === 'ui/initialize') source.postMessage({
            jsonrpc:'2.0', method:'ui/notifications/tool-result', params:${JSON.stringify(studio).replace(/</g, '\\u003c')}
          }, '*');
        });
      </script>`,
    }));
    await page.route(app + '/', route => route.fulfill({ contentType: 'text/html',
      body: widget.replace('<head>', '<head><script>window.FRAME_TEST_CONTEXT = true;</script>'),
    }));
    await page.goto(host + '/', { waitUntil: 'domcontentloaded' });
    const embedded = page.frameLocator('#shell').frameLocator('#studio');
    const viewer = embedded.locator('#viewer');
    await embedded.getByText('Nested frame fixture', { exact: true }).first().waitFor({ state: 'attached' });
    await viewer.evaluate(canvas => { canvas.dataset.playbackTest = 'mounted'; });
    await embedded.locator('#play').tap();
    await viewer.evaluate(async () => {
      const deadline = performance.now() + 4000;
      while (window.__frame.T < 0.25 || !performance.getEntriesByName('frame-first-preview').length) {
        if (performance.now() > deadline) {
          const sources = [...window.__frame.slots.values()].map(({el}) => ({ready:el.readyState,paused:el.paused,error:el.error?.code,detail:el.error?.message,time:el.currentTime}));
          throw new Error(`Live source preview did not play (${document.querySelector('#viewMode').textContent}, t=${window.__frame.T}, ${JSON.stringify(sources)})`);
        }
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    });
    t.diagnostic(`Fixture first preview frame at ${(await viewer.evaluate(() => performance.getEntriesByName('frame-first-preview')[0].startTime)).toFixed(0)} ms after widget navigation`);
    await embedded.locator('#play').tap();
    await page.setViewportSize({ width: 1120, height: 1030 });
    await embedded.getByRole('button', { name: 'Plan in chat' }).click();
    assert.match(await embedded.getByLabel('Planning skill').textContent(), /caption-story · v1/);
    await embedded.getByRole('button', { name: 'Request draft' }).click();
    await embedded.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(drafts.length, 1);
    const [draft] = drafts;
    const prompt = draft.content[0].text;
    assert.equal(draft.role, 'user');
    assert.ok(prompt.includes(id) && prompt.includes(before.rev));
    const pin = prompt.match(/frame_read_skill.*name "caption-story" and expected_digest "(sha256:[0-9a-f]{64})"/);
    assert.ok(pin);
    assert.match(prompt, /frame_preview/);
    assert.match(prompt, /review in chat only/);
    const instructions = await okTool('frame_read_skill', { name: 'caption-story', expected_digest: pin[1] });
    assert.equal(instructions.structuredContent.version, '1');
    const evidence = await okTool('frame_preview', { project_id: id, times: [.25, 1.5, 2.75] });
    assert.equal(evidence.content.filter(item => item.type === 'image').length, 3);
    const afterPlanning = (await okTool('frame_project_state', { project_id: id })).structuredContent;
    assert.equal(afterPlanning.rev, before.rev, 'preview caching does not edit the timeline');
    assert.deepEqual(afterPlanning.clips, before.clips);
    assert.equal(edits.length, 0, 'planning never calls the editing surface');

    for (const [handle, direction, expectedIn, expectedOut, nextStart] of [
      ['r', -1, .5, 2, 1.5], ['l', 1, 1, 2, 1],
    ]) {
      const clip = embedded.locator(`.clip[data-id="${first.id}"]`);
      const edge = clip.locator(`.h.${handle}`);
      await edge.scrollIntoViewIfNeeded();
      const box = await edge.boundingBox();
      assert.ok(box && box.x > 172 && box.y > 158, 'handle coordinates include both frame offsets');
      const clipWidth = await clip.evaluate(el => parseFloat(el.style.width));
      const pps = clipWidth / (handle === 'r' ? 2 : 1.5);
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + direction * .5 * pps, y, { steps: 8 });
      await page.mouse.up();
      const count = handle === 'r' ? 1 : 2;
      for (let attempt = 0; edits.length < count && attempt < 50; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(edits.length, count);
      assert.ok(!edits.at(-1).isError, edits.at(-1).content?.[0]?.text);
      const state = (await okTool('frame_project_state', { project_id: id })).structuredContent;
      const byId = Object.fromEntries(state.clips.map(c => [c.id, c]));
      assert.equal(byId[first.id].start, 0);
      for (const [actual, expected] of [[byId[first.id].source_in, expectedIn],
        [byId[first.id].source_out, expectedOut], [byId[second.id].start, nextStart],
        [byId[caption.id].start, nextStart]]) {
        assert.ok(Math.abs(actual - expected) < .025, `Expected ${expected}s, got ${actual}s`);
      }
    }
    assert.equal(await viewer.getAttribute('data-playback-test'), 'mounted');
    await viewer.evaluate(() => window.__frame.seek(0));
    await embedded.locator('#play').click();
    await viewer.evaluate(async () => {
      const deadline = performance.now() + 5000;
      const playingSecondClip = () => [...window.__frame.slots.values()].some(slot => slot.el.readyState >= 2 && !slot.el.paused && slot.el.currentTime >= 0.15 && slot.el.currentTime < 1);
      while (window.__frame.T < 1.25 || !playingSecondClip()) {
        if (performance.now() > deadline) throw new Error('Preview did not play across the revised cut');
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    });

    // Exercise native touch capture and the compact controls against the shared engine.
    await page.setViewportSize({ width: 430, height: 932 });
    assert.equal(await viewer.evaluate(canvas => {
      const edge = canvas.getBoundingClientRect();
      const controls = document.querySelector('#phoneEditor').getBoundingClientRect();
      return edge.left >= 0 && edge.right <= innerWidth && controls.right <= innerWidth;
    }), true, 'the player and controls fit the mobile viewport');
    await embedded.getByRole('button', { name: 'Full screen', exact: true }).tap();
    await embedded.getByRole('button', { name: 'Exit full screen' }).waitFor();
    await embedded.getByRole('button', { name: 'Exit full screen' }).tap();
    await embedded.getByRole('button', { name: 'Full screen', exact: true }).waitFor();
    await embedded.locator('#play').tap();
    const phoneClip = embedded.locator(`.clip[data-id="${first.id}"]`);
    await phoneClip.tap();
    const edge = await phoneClip.locator('.h.r').boundingBox();
    const width = await phoneClip.evaluate(clip => Number.parseFloat(clip.style.width));
    const cdp = await page.context().newCDPSession(page);
    const x = edge.x + edge.width / 2, y = edge.y + edge.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + width * .5, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const trim = await waitForPhoneEdit(3);
    assert.equal(trim.clips.find(c => c.id === second.id).start, 1.5);
    assert.equal(trim.clips.find(c => c.id === caption.id).start, 1.5);

    await embedded.getByRole('button', { name: 'Slip', exact: true }).tap();
    await setPhoneRange('#phoneSource', .2);
    const slip = (await waitForPhoneEdit(4)).clips.find(c => c.id === first.id);
    assert.deepEqual([slip.start, slip.in, slip.out], [0, .2, 1.7]);
    await setPhoneRange('#phonePosition', .25);
    assert.equal((await waitForPhoneEdit(5)).clips.find(c => c.id === first.id).x, .25);
    await setPhoneRange('#phoneScale', 1.5);
    assert.equal((await waitForPhoneEdit(6)).clips.find(c => c.id === first.id).scale, 1.5);
    await setPhoneRange('#phoneScrub', .5);
    await embedded.getByRole('button', { name: 'Split', exact: true }).tap();
    assert.equal((await waitForPhoneEdit(7)).clips.length, 4);
    await embedded.getByRole('button', { name: 'Delete', exact: true }).tap();
    const removed = await waitForPhoneEdit(8);
    assert.equal(removed.clips.length, 3);
    assert.equal(removed.clips.find(c => c.id === second.id).start, 1);
    assert.equal(removed.clips.find(c => c.id === caption.id).start, 1);
    assert.equal(await viewer.getAttribute('data-playback-test'), 'mounted');

    async function waitForPhoneEdit(count) {
      for (let attempt = 0; edits.length < count && attempt < 50; attempt++) await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(edits.length, count);
      assert.ok(!edits.at(-1).isError, edits.at(-1).content?.[0]?.text);
      return edits.at(-1)._meta.editor;
    }

    async function setPhoneRange(selector, value) {
      const input = embedded.locator(selector);
      await input.evaluate((el, value) => {
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
    }
  } finally {
    await browser.close();
  }
});

test('optional click skill imports durable audio, is idempotent, exports on-cut sound and undoes together',async()=>{
 const id=(await okTool('frame_create_project',{name:'Isolated sound pass',aspect:'16:9'})).structuredContent.project_id;
 const footage=(await okTool('frame_list_footage')).structuredContent.footage;
 const imported=await okTool('frame_import_footage',{project_id:id,footage_ids:[footage[0].footage_id]});const asset=imported.structuredContent.imported[0].asset_id;
 let state;for(let i=0;i<2;i++)state=await okTool('frame_add_clip',{project_id:id,asset_id:asset,source_out:1,volume:0});
 const before=state._meta.studio.rev;
 const stale=await tool('frame_run_workflow',{project_id:id,name:'click_on_cuts',expected_rev:'stale'});assert.equal(stale.isError,true);
 state=await okTool('frame_project_state',{project_id:id});assert.equal(state._meta.studio.rev,before,'stale call imports nothing');
 state=await okTool('frame_run_workflow',{project_id:id,name:'click_on_cuts',expected_rev:before});
 let clicks=state._meta.editor.clips.filter(c=>c.kind==='audio');assert.equal(clicks.length,1);assert.equal(clicks[0].start,1);assert.equal(clicks[0].out,.08);
 const clickId=clicks[0].id,rev=state._meta.studio.rev;
 state=await okTool('frame_run_workflow',{project_id:id,name:'click_on_cuts',expected_rev:rev});assert.equal(state._meta.studio.rev,rev);assert.equal(state._meta.editor.clips.find(c=>c.kind==='audio').id,clickId);
 const start=await okTool('frame_render_start',{project_id:id,quality:'draft'});let job;
 for(let n=0;n<120;n++){job=(await okTool('frame_render_status',{job_id:start.structuredContent.job_id})).structuredContent;if(!['queued','working'].includes(job.status))break;await new Promise(r=>setTimeout(r,500));}
 assert.equal(job.status,'completed',JSON.stringify(job));const file=path.join(tmp,'click-pass.mp4');fs.writeFileSync(file,Buffer.from(await(await fetch(job.download_url)).arrayBuffer()));
 const pcm=spawnSync('ffmpeg',['-v','error','-i',file,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1']).stdout;
 const samples=new Float32Array(pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength));
 const peak=(from,to)=>samples.slice(Math.round(from*48000),Math.round(to*48000)).reduce((m,v)=>Math.max(m,Math.abs(v)),0);
 assert.ok(peak(.2,.8)<.001,'no opening click or footage audio');assert.ok(peak(.99,1.09)>.01,'export contains the click at the cut');assert.ok(peak(1.3,1.8)<.001,'no trailing sound');
 await okTool('frame_undo',{project_id:id});state=await okTool('frame_project_state',{project_id:id});assert.equal(state._meta.editor.clips.filter(c=>c.kind==='audio').length,0,'no-op rerun does not consume undo');
});

test('refresh tokens rotate; a reused refresh token revokes the grant', async () => {
  const t = await (await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId }) })).json();
  assert.ok(t.access_token && t.refresh_token !== refresh);
  assert.equal((await mcp('ping', {}, t.access_token)).status, 200);
  const replay = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId }) });
  assert.equal(replay.status, 400);
  assert.equal((await mcp('ping', {}, t.access_token)).status, 401, 'the whole grant is revoked after refresh-token reuse');
});

test('OAuth: confidential clients (client_secret_basic) must present their secret', async () => {
  const reg = await (await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Confidential host', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' }) })).json();
  assert.equal(reg.token_endpoint_auth_method, 'client_secret_basic'); assert.match(reg.client_secret, /^frs_/);
  const verifier = b64url(randomBytes(32)), challenge = b64url(createHash('sha256').update(verifier).digest());
  const page = await (await fetch(`${base}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' })}`)).text();
  const request = /name="request" value="([^"]+)"/.exec(page)[1];
  const loc = (await fetch(`${base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request, code: codes.at(-1) }) })).headers.get('location');
  const code = new URL(loc).searchParams.get('code');
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier });
  const basic = (secret) => 'Basic ' + Buffer.from(`${reg.client_id}:${secret}`).toString('base64');
  assert.equal((await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basic('frs_wrong') }, body })).status, 401);
  const t = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basic(reg.client_secret) }, body });
  assert.equal(t.status, 200);
  assert.equal((await mcp('ping', {}, (await t.json()).access_token)).status, 200);
});
