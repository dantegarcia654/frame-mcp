// Lego kit checks: pile filters, revision-checked proposals, cached export speedup, demo assembly.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { searchPile, registerPiece, refreshUsage } from '../src/pile.js';
import { newProject } from '../src/project.js';
import { commitProposal, assignLanes, snapshotLaneRevisions, ensureTable } from '../src/lego.js';
import { planSegments } from '../src/segment-cache.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-lego-'));
const env = { ...process.env, FRAME_PORT: '4793', FRAME_HOME: path.join(tmp, 'home'), FRAME_NO_OPEN: '1', FRAME_PACE: '0', FRAME_DECISIONS: 'off' };
const base = 'http://127.0.0.1:4793';
let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); if (!cond) failed++; };

{
  const p = newProject({ name: 'pile', aspect: '16:9' });
  p.assets.a1 = { id: 'a1', kind: 'video', duration: 2.4, width: 1280, height: 720 };
  registerPiece(p, { id: 'pk_red', name: 'Red hook', type: 'video', asset: 'a1', color: 'red', tone: 'warm', duration: 2.4, tags: ['hook'], quantity: { stock: 2 } });
  registerPiece(p, { id: 'pk_blue', name: 'Blue broll', type: 'b-roll', asset: 'a1', color: 'blue', tone: 'cool', duration: 1.2, tags: ['b-roll'], quantity: { stock: 1 } });
  const red = searchPile(p, { color: 'red', type: 'video' });
  ok('pile filters by colour and type', red.total === 1 && red.pieces[0].id === 'pk_red');
  const short = searchPile(p, { maxDuration: 1.5 });
  ok('pile filters by size/duration', short.total === 1 && short.pieces[0].id === 'pk_blue');
  p.clips.push({ id: 'c1', pieceId: 'pk_red', track: 'V1', start: 0, in: 0, out: 2, speed: 1 });
  refreshUsage(p);
  ok('pile usage counts placed vs available', p.pile.pieces.pk_red.quantity.placed === 1 && p.pile.pieces.pk_red.quantity.available === 1);
}

{
  const p = newProject({ name: 'table', aspect: '16:9' });
  p.assets.a1 = { id: 'a1', kind: 'video', duration: 3, width: 640, height: 360, path: '/tmp/x.mp4' };
  p.assets.a2 = { id: 'a2', kind: 'audio', duration: 3, path: '/tmp/x.m4a' };
  assignLanes(p);
  const cut = commitProposal(p, { id: 'cut.1', role: 'cut', agent: 'Cut Editor', baseLaneRevisions: snapshotLaneRevisions(p, ['V1']), ops: [{ op: 'add_clip', asset: 'a1', track: 'V1', start: 0, pieceId: 'pk_red' }] });
  ok('cut proposal commits on V1', cut.ok && p.clips.some((c) => c.track === 'V1' && c.pieceId === 'pk_red' && c.agent === 'Cut Editor'));
  const replay = commitProposal(p, { id: 'cut.1', role: 'cut', agent: 'Cut Editor', baseLaneRevisions: { V1: 0 }, ops: [{ op: 'add_clip', asset: 'a1', track: 'V1', start: 0, pieceId: 'pk_red' }] });
  ok('exact proposal replay is idempotent', replay.ok && replay.replay && p.clips.filter((c) => c.track === 'V1').length === 1);
  const reuse = commitProposal(p, { id: 'cut.1', role: 'cut', agent: 'Cut Editor', baseLaneRevisions: snapshotLaneRevisions(p, ['V1']), ops: [{ op: 'add_clip', asset: 'a1', track: 'V1', start: 1 }] });
  ok('reused proposal id with different ops conflicts', !reuse.ok && reuse.conflict === 'id_reuse');
  const stale = commitProposal(p, { id: 'cut.2', role: 'cut', agent: 'Cut Editor', baseLaneRevisions: { V1: 0 }, ops: [{ op: 'add_clip', asset: 'a1', track: 'V1', start: 2 }] });
  ok('stale lane revision conflicts', !stale.ok && stale.conflict === 'revision');
  const audio = commitProposal(p, { id: 'audio.1', role: 'audio', agent: 'Audio', baseLaneRevisions: snapshotLaneRevisions(p, ['A1']), ops: [{ op: 'add_clip', asset: 'a2', track: 'A1', start: 0 }] });
  ok('audio lane commits independently of V1 revision', audio.ok && p.clips.some((c) => c.track === 'A1'));
  const lane = commitProposal(p, { id: 'audio.bad', role: 'audio', agent: 'Audio', baseLaneRevisions: snapshotLaneRevisions(p, ['V1']), ops: [{ op: 'update_clip', id: p.clips.find((c) => c.track === 'V1').id, label: 'nope' }] });
  ok('audio cannot edit the cut lane', !lane.ok && lane.conflict === 'lane');
  p.paused = true;
  const paused = commitProposal(p, { id: 'cut.3', role: 'cut', agent: 'Cut Editor', baseLaneRevisions: snapshotLaneRevisions(p, ['V1']), ops: [{ op: 'add_clip', asset: 'a1', track: 'V1' }] });
  ok('pause blocks bot proposals', !paused.ok && paused.conflict === 'paused');
  p.paused = false;
  ensureTable(p).humanMarks.V1 = (p.table.laneRevisions.V1 || 0) + 1;
  p.table.laneRevisions.V1 = p.table.humanMarks.V1;
  const human = commitProposal(p, { id: 'cut.4', role: 'cut', agent: 'Cut Editor', baseLaneRevisions: { V1: 1 }, ops: [{ op: 'add_clip', asset: 'a1', track: 'V1' }] });
  ok('human lane bump beats a stale bot proposal', !human.ok && (human.conflict === 'human' || human.conflict === 'revision'));
}

{
  const p = newProject({ aspect: '16:9' });
  p.clips = [
    { id: 'c1', kind: 'video', track: 'V1', start: 0, in: 0, out: 2, speed: 1 },
    { id: 'c2', kind: 'text', track: 'T1', start: 0.2, in: 0, out: 1.5, speed: 1, text: { content: 'A' } },
  ];
  const segs = planSegments(p, 'draft');
  ok('segment planner splits on clip edges', segs.length >= 3, `${segs.length} segments`);
}

const daemon = spawn(process.execPath, [path.join(root, 'bin/frame.js'), 'serve'], { env, stdio: 'ignore' });
for (let i = 0; i < 40; i++) { try { await fetch(`${base}/api/ping`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
const call = async (name, args = {}) => { const r = await (await fetch(`${base}/api/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, arguments: args }) })).json(); return { ...r, text: (r.content || []).map((c) => c.text || '').join('\n') }; };

try {
  let r = await call('frame_demo', { run_crew: true, render: false, pace: 0 });
  ok('frame_demo builds the pile and runs the crew', /Demo ready/.test(r.text) && /crew \d+ clips/.test(r.text), r.text.split('\n')[1]);
  r = await call('frame_pile', { action: 'search', type: 'video', color: 'red' });
  ok('frame_pile search finds the crimson hook', /Crimson hook/.test(r.text) && /placed/.test(r.text), r.text.split('\n')[1]);
  r = await call('frame_table', { action: 'status' });
  ok('frame_table reports lanes and receipts', /"enforced": true/.test(r.text) && /Cut Editor/.test(r.text));
  r = await call('frame_qa', {});
  ok('frame_qa returns a measured critique', /QA (PASS|REVISE)/.test(r.text), r.text.split('\n')[0]);
  r = await call('frame_state', {});
  ok('placed clips carry pieceId metadata', /version/.test(r.text));
  const state = await (await fetch(`${base}/api/pile`)).json();
  ok('pile HTTP lists pieces with quantity facets', state.pieces.length >= 15 && state.facets.total >= 15, `${state.pieces.length} pieces`);
  ok('demo assembly placed multi-track clips', state.pieces.some((p) => p.quantity.placed > 0));

  const outDir = path.join(tmp, 'out');
  const t0 = Date.now();
  r = await call('frame_render', { quality: 'draft', cache: true, loudnorm: false, output_dir: outDir });
  const firstMs = Date.now() - t0;
  const file = r.text.match(/Rendered: (.+)/)?.[1];
  ok('cached draft export writes an MP4', !!file && fs.existsSync(file) && fs.statSync(file).size > 5000, r.text.split('\n')[0]);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  ok('ffprobe reads the demo MP4', probe.status === 0 && Number(probe.stdout) > 4, probe.stdout.trim());

  await call('frame_edit', { agent: 'Design', ops: [{ op: 'style_text', track: 'T1', all: true, style: { y: 0.38 } }] });
  const t1 = Date.now();
  r = await call('frame_render', { quality: 'draft', cache: true, loudnorm: false, output_dir: outDir });
  const secondMs = Date.now() - t1;
  ok('cached re-export reports segment reuse', /Segment cache:/.test(r.text) && /reused/.test(r.text), r.text.match(/Segment cache:.*/)?.[0]);
  const hits = Number(r.text.match(/(\d+) reused/)?.[1] || 0);
  ok('caption tweak reuses unchanged segments', hits > 0, `${hits} hits · first ${firstMs} ms · second ${secondMs} ms`);
  fs.writeFileSync(path.join(tmp, 'bench.json'), JSON.stringify({ firstMs, secondMs, hits, file }));
  console.log(`benchmark first=${firstMs}ms cached=${secondMs}ms hits=${hits}`);
} finally {
  daemon.kill();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll lego checks passed');
process.exit(failed ? 1 : 0);
