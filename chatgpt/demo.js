import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { run } from '../src/util.js';

const children = [];
const home = process.env.FRAME_HOME ? resolve(process.env.FRAME_HOME) : await mkdtemp(join(tmpdir(), 'frame-chatgpt-'));
const port = process.env.FRAME_PORT || '4792';
const base = 'http://127.0.0.1:' + port;
const env = { ...process.env, FRAME_HOME: home, FRAME_PORT: port, FRAME_NO_OPEN: '1',
  FRAME_CHATGPT_DEMO: '1' };

function launch(script, args = [], overrides = {}) {
  const child = spawn(process.execPath, [new URL(script, import.meta.url).pathname, ...args],
    { env: { ...env, ...overrides }, stdio: 'inherit' });
  children.push(child);
  return child;
}

const stop = () => { for (const child of children) child.kill(); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

async function ready(daemon) {
  for (let i = 0; i < 60 && daemon.exitCode === null; i++) {
    try {
      const response = await fetch(base + '/api/ping', { signal: AbortSignal.timeout(500) });
      if (response.ok && (await response.json()).pid === daemon.pid) return;
    } catch {}
    await delay(100);
  }
  throw new Error('The isolated FRAME daemon failed to start. Check FRAME_PORT.');
}

async function call(name, args) {
  const response = await fetch(base + '/api/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, arguments: args })
  });
  const result = await response.json();
  if (!response.ok || result.isError) throw new Error(result.content?.[0]?.text || 'FRAME tool failed.');
}

try {
  await mkdir(home, { recursive: true });
  await access(new URL('./dist/editor.html', import.meta.url));
  const daemon = launch('../bin/frame.js', ['serve']);
  await ready(daemon);

  let project;
  try { project = JSON.parse(await readFile(join(home, 'state.json'), 'utf8')).current; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!project) {
    const fixture = join(home, 'motion-test.mp4');
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '8',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', fixture]);
    await call('frame_start', { name: 'FRAME motion test', aspect: '640x360' });
    project = JSON.parse(await readFile(join(home, 'state.json'), 'utf8')).current;
    await call('frame_import', { project_id: project, paths: [fixture], prepare: false, decide: false });
    await call('frame_edit', { project_id: project, fast: true, ops: [{ op: 'add_clip', asset: 'a1' }] });
  }
  const state = await fetch(base + '/api/chatgpt-project/' + project);
  if (!state.ok || !(await state.json()).clips.length) throw new Error('The demo project has no timeline clips.');
  const adapter = launch('./server.js', [], { FRAME_CHATGPT_PROJECT: project });
  daemon.once('exit', () => adapter.kill());
  console.log('Demo data: ' + home);
  const [code] = await once(adapter, 'exit');
  process.exitCode = code ?? 0;
} finally {
  stop();
}
