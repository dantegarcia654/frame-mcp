import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const tmp = mkdtempSync(path.join(tmpdir(), 'frame-assembly-'));
const port = process.env.FRAME_ASSEMBLY_TEST_PORT || '4893';
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env, FRAME_PORT: port, FRAME_HOME: tmp, FRAME_NO_OPEN: '1',
  FRAME_ASSEMBLY_EXPERIMENT: '1', FRAME_DECISIONS: '0', FRAME_PACE: '0',
};
let daemon, stream;
const pathFor = (id) => path.join(tmp, 'projects', id, 'project.json');
const load = (id) => JSON.parse(readFileSync(pathFor(id), 'utf8'));
const clips = (id) => load(id).clips.filter((clip) => clip.track === 'V1');
const tools = async () => (await (await fetch(base + '/api/tools')).json()).tools;
const post = async (route, payload) => (await fetch(base + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
})).json();
const call = (name, args) => post('/api/call', { name, arguments: args });
const ui = (action, args = {}) => post('/api/ui', { action, ...args });

async function waitFor(fn) {
  for (let i = 0; i < 100; i++) {
    const result = await fn();
    if (result) return result;
    await sleep(20);
  }
  throw new Error('Expected Frame state did not arrive.');
}

async function start() {
  daemon = spawn(process.execPath, [fileURLToPath(new URL('../bin/frame.js', import.meta.url)), 'serve'], { env, stdio: 'ignore' });
  await waitFor(async () => {
    try { return (await (await fetch(base + '/api/ping')).json()).pid === daemon.pid; }
    catch { return false; }
  });
  const abort = new AbortController();
  const response = await fetch(base + '/api/events', { signal: abort.signal });
  const events = [];
  const received = (async () => {
    let buffer = '';
    try {
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk;
        while (buffer.includes('\n\n')) {
          const split = buffer.indexOf('\n\n');
          const line = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
        }
      }
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    }
  })();
  stream = { abort, events, received };
}

async function stop(signal = 'SIGTERM') {
  if (!daemon) return;
  stream?.abort.abort();
  await stream?.received;
  const exited = once(daemon, 'exit');
  daemon.kill(signal);
  await exited;
  daemon = null;
  stream = null;
}

const media = ['red', 'green', 'blue'].map((color) => path.join(tmp, `${color}.mp4`));
const candidate = (asset, score, at = 0) => ({ asset, in: at, score });
const manifest = {
  version: 1,
  sequences: [
    { id: 'intro', slots: [{ id: 'open', seconds: 0.6, candidates: [candidate('a1', 0.9)] }] },
    { id: 'middle', transition: 'fade-in', slots: [{ id: 'show', seconds: 0.7, candidates: [candidate('a1', 0.9), candidate('a2', 0.8)] }] },
    { id: 'close', slots: [{ id: 'result', seconds: 0.5, candidates: [candidate('a2', 0.9), candidate('a3', 0.8, 0.1)] }] },
  ],
};

async function checkWorkerFallback() {
  process.env.FRAME_ASSEMBLY_EXPERIMENT = '1';
  const { createAssemblyRunner, validateAssemblyProposal } = await import('../src/assembly-experiment.js');
  const { newProject } = await import('../src/project.js');
  const { applyRevision } = await import('../src/revisions.js');
  const fixture = newProject();
  fixture.assets = Object.fromEntries(['a1', 'a2', 'a3'].map((id) => [id, { id, kind: 'video', duration: 2 }]));
  const proposals = [];
  let closed = 0;
  const run = createAssemblyRunner({
    workerTimeoutMs: 10,
    launchWorker: () => ({ propose: () => new Promise(() => {}), close: () => { closed++; } }),
    persist: (project, journal) => { project.assemblyExperiment = journal; },
    commit(project, proposal, receipt) {
      proposals.push(proposal);
      const ids = proposal.ops.flatMap((op) => applyRevision(project, op).clipIds);
      project.assemblyExperiment = receipt(project, ids, Date.now());
      return project.assemblyExperiment;
    },
  });
  const result = await run(fixture, { run_id: 'timeout', manifest });
  assert.equal(result.state, 'done');
  assert.equal(result.effectiveMode, 'single');
  assert.equal(result.fallback, 'Worker stopped before delivery.');
  assert.equal(closed, 3);
  const first = proposals[0];
  const reordered = Object.fromEntries(Object.entries(first).reverse());
  assert.equal(validateAssemblyProposal(fixture, fixture.assemblyExperiment, reordered), false);
  assert.throws(() => validateAssemblyProposal(fixture, fixture.assemblyExperiment, { ...first, ops: [] }), /reused for different operations/);
  assert.equal(fixture.clips.length, 3);
}

async function project(name) {
  const result = await call('frame_start', { name, aspect: '160x90' });
  assert(!result.isError, JSON.stringify(result));
  const id = JSON.parse(readFileSync(path.join(tmp, 'state.json'))).current;
  const imported = await call('frame_import', { project_id: id, paths: media, prepare: false, decide: false });
  assert(!imported.isError && Object.keys(load(id).assets).length === 3);
  return id;
}

async function assemble(id, extra) {
  const reply = await call('frame_assemble', { project_id: id, ...extra });
  assert(!reply.isError, JSON.stringify(reply));
  return JSON.parse(reply.content[0].text);
}

function selection(id) {
  return clips(id).map(({ asset, label, start, in: from, out, fadeIn }) => ({ asset, label, start, from, out, fadeIn }));
}

const ffmpeg = (args) => {
  const run = spawnSync('ffmpeg', ['-v', 'error', '-filter_threads', '1', ...args], { maxBuffer: 4e6 });
  assert.equal(run.status, 0, run.stderr.toString());
  return run.stdout;
};
const rgbFrame = (file, at) => ffmpeg([
  ...(at === undefined ? [] : ['-ss', String(at)]), '-i', file,
  '-vf', 'scale=1:1', '-frames:v', '1', '-pix_fmt', 'rgb24', '-threads', '1', '-f', 'rawvideo', '-',
]);

try {
  await checkWorkerFallback();
  media.forEach((file, index) => ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${['red', 'green', 'blue'][index]}:s=160x90:r=30:d=2`,
    '-threads', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]));
  await start();
  assert((await tools()).some((tool) => tool.name === 'frame_assemble'));

  const single = await project('Single assembly');
  const singleResult = await assemble(single, { run_id: 'single', mode: 'single', manifest });
  assert.equal(singleResult.state, 'done');
  const parallel = await project('Parallel assembly');
  const parallelResult = await assemble(parallel, { run_id: 'parallel', mode: 'parallel', manifest });
  assert.equal(parallelResult.state, 'done');
  assert.equal(parallelResult.effectiveMode, 'parallel');
  assert.equal(parallelResult.conflicts, 0);
  assert.equal(parallelResult.inferenceCostUsd, 0);
  assert.deepEqual(parallelResult.continuity, { seams: 2, repeatedSourceSeams: 0, timingErrors: 0 });
  assert.deepEqual(selection(single), selection(parallel));
  assert.deepEqual(selection(parallel), [
    { asset: 'a1', label: 'open', start: 0, from: 0, out: 0.6, fadeIn: undefined },
    { asset: 'a2', label: 'show', start: 0.6, from: 0, out: 0.7, fadeIn: 0.15 },
    { asset: 'a3', label: 'result', start: 1.3, from: 0.1, out: 0.6, fadeIn: undefined },
  ]);
  await waitFor(() => stream.events.some((event) => event.project?.id === parallel && event.project.clips.length === 3));
  const counts = stream.events.filter((event) => event.project?.id === parallel && event.focus?.agent.startsWith('Assembly')).map((event) => {
    assert.equal(event.project.assemblyExperiment, undefined);
    return event.project.clips.length;
  });
  assert.deepEqual(counts, [1, 2, 3]);

  const render = await call('frame_render', { project_id: parallel, quality: 'draft', loudnorm: false, output_dir: tmp });
  assert(!render.isError, JSON.stringify(render));
  const mp4 = render.content[0].text.match(/^Rendered: (.+)$/m)?.[1];
  assert(mp4, JSON.stringify(render));
  for (const [index, time] of [0.3, 1.0, 1.5].entries()) {
    const preview = await call('frame_view', { project_id: parallel, t: time });
    const jpg = path.join(tmp, `preview-${index}.jpg`);
    writeFileSync(jpg, Buffer.from(preview.content.find((item) => item.type === 'image').data, 'base64'));
    const previewFrame = rgbFrame(jpg);
    const exportFrame = rgbFrame(mp4, time);
    assert.equal(previewFrame.length, 3);
    assert.equal(exportFrame.length, 3);
    assert(previewFrame[index] > 100 && exportFrame[index] > 100);
    assert([...previewFrame].every((channel, i) => Math.abs(channel - exportFrame[i]) < 10));
  }

  const retry = await project('Paused and restarted assembly');
  const interrupted = await assemble(retry, { run_id: 'retry', manifest, max_sequences: 1 });
  assert.equal(interrupted.state, 'interrupted');
  const firstId = clips(retry)[0].id;
  assert.equal(clips(retry).length, 1);
  await ui('pause', { project: retry });
  assert.equal((await assemble(retry, { run_id: 'retry' })).state, 'paused');
  assert.equal(clips(retry).length, 1);
  await ui('resume', { project: retry });
  await stop('SIGKILL');
  await start();
  const saved = await assemble(retry, { action: 'status' });
  assert.equal(saved.state, 'interrupted');
  assert.deepEqual(saved.committed, interrupted.committed);
  const requests = await Promise.all([assemble(retry, { run_id: 'retry' }), assemble(retry, { run_id: 'retry' })]);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[0].state, 'done');
  assert.deepEqual(selection(retry), selection(parallel));
  assert.equal(clips(retry)[0].id, firstId);
  assert.equal(load(retry).revisions.length, 3);
  const changed = structuredClone(manifest);
  changed.sequences[0].slots[0].seconds = 0.8;
  assert((await call('frame_assemble', { project_id: retry, run_id: 'retry', manifest: changed })).isError);

  const conflict = await project('Human edit while interrupted');
  await assemble(conflict, { run_id: 'conflict', manifest, max_sequences: 1 });
  const clip = clips(conflict)[0];
  await ui('ops', { project: conflict, ops: [{ op: 'update_clip', id: clip.id, label: 'Human selection' }] });
  const result = await call('frame_assemble', { project_id: conflict, run_id: 'conflict' });
  assert(result.isError && /V1 changed/.test(result.content[0].text));
  assert.equal(clips(conflict).length, 1);
  assert.equal(clips(conflict)[0].label, 'Human selection');
  assert.equal((await assemble(conflict, { action: 'status' })).conflicts, 1);

  console.log(JSON.stringify({ synthetic: true, single: singleResult, parallel: parallelResult, mountedStreamFrames: counts, comparedExportFrames: 3 }));
  console.log('✓ Assembly flag, baseline parity, native edits, continuity, preview/export frames, restart, duplicate messages, worker timeout and human conflict');
} finally {
  await stop();
  rmSync(tmp, { recursive: true, force: true });
}
