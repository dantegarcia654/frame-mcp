import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium } from 'playwright';
import { run } from '../src/util.js';

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function until(poll, title) {
  for (let i = 0; i < 120; i++) {
    try { const value = await poll(); if (value) return value; } catch {}
    await wait(100);
  }
  throw new Error('Timed out waiting for ' + title);
}

test('HTTP MCP and browser edit a real FRAME project through one persistent timeline', { timeout: 90000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'frame-chatgpt-test-'));
  const framePort = await freePort();
  const adapterPort = await freePort();
  const origin = 'http://127.0.0.1:' + adapterPort;
  const base = 'http://127.0.0.1:' + framePort;
  const options = {
    env: { ...process.env, FRAME_HOME: home, FRAME_PORT: String(framePort), FRAME_PACE: '0',
      FRAME_CHATGPT_PORT: String(adapterPort), FRAME_CHATGPT_ORIGIN: origin, FRAME_CHATGPT_BIND: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe']
  };
  const clients = [];
  let browser, service, log = '';

  function launch(script, ...args) {
    const proc = spawn(process.execPath, [new URL(script, import.meta.url).pathname, ...args], options);
    for (const stream of [proc.stdout, proc.stderr]) stream.on('data', data => { log += data; });
    return proc;
  }
  async function stop(proc) {
    if (proc?.exitCode !== null || proc.signalCode) return;
    const done = once(proc, 'exit');
    proc.kill();
    await done;
  }
  async function connect() {
    const client = new Client({ name: 'FRAME integration test', version: '1.0.0' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin)));
    return (name, args = {}) => client.callTool({ name, arguments: args });
  }
  const edit = (call, version, operation) => call('frame_edit_clip', { expected_version: version, operation });
  const inspect = async (call) => {
    const result = await call('frame_inspect');
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    return result.structuredContent;
  };

  try {
    service = launch('./demo.js');
    await until(async () => (await fetch(origin)).ok, 'isolated demo');
    const call = await connect();
    const { tools } = await clients[0].listTools();
    const open = tools.find(tool => tool.name === 'frame_open_editor');
    assert.deepEqual(open._meta['openai/ui'].entrypoints.map(x => x.type), ['global', 'thread']);
    assert.deepEqual(tools.find(tool => tool.name === 'frame_editor_edit')._meta.ui.visibility, ['app']);
    assert.deepEqual(tools.find(tool => tool.name === 'frame_edit_clip')._meta.ui.visibility, ['model']);
    const resource = await clients[0].readResource({ uri: open._meta.ui.resourceUri });
    assert.equal(resource.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.deepEqual(resource.contents[0]._meta['openai/ui'].availableDisplayModes, ['inline', 'fullscreen']);

    const before = await inspect(call);
    assert.equal(before.duration, 8);
    assert.equal(before.clips.length, 1);
    const asset = await fetch(origin + '/media/' + before.id + '/a1', { headers: { Range: 'bytes=0-63' } });
    assert.equal(asset.status, 206);
    assert.equal((await asset.arrayBuffer()).byteLength, 64);
    assert.equal((await fetch(origin + '/api/shutdown', { method: 'POST' })).status, 404);
    assert.equal((await fetch(origin + '/media/p_other/a1')).status, 404);
    const initialPanel = await call('frame_open_editor');
    assert(!JSON.stringify(initialPanel).includes(home), 'local media paths must stay on the daemon');

    let executablePath = process.env.FRAME_TEST_CHROMIUM;
    if (!executablePath) {
      try { await access('/usr/bin/chromium'); executablePath = '/usr/bin/chromium'; } catch {}
    }
    browser = await chromium.launch({ executablePath });
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') log += message.text() + '\n'; });
    page.on('requestfailed', req => { log += req.failure()?.errorText + ' ' + req.url() + '\n'; });
    await page.goto(origin);
    const view = page.frameLocator('#panel');
    await view.getByText('FRAME motion test', { exact: true }).waitFor();
    const canvas = view.locator('#viewer');
    await canvas.evaluate(el => { window.originalCanvas = el; });
    const frames = await canvas.evaluate(async el => {
      const paint = () => [...el.getContext('2d').getImageData(0, 0, el.width, el.height).data];
      const deadline = Date.now() + 5000;
      while (![...window.__frame.slots.values()].some(s => s.el.readyState >= 2) && Date.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 50));
      window.originalVideo = window.__frame.slots.get('V1:0')?.el;
      const start = paint();
      window.__frame.seek(2);
      await new Promise(resolve => setTimeout(resolve, 500));
      const later = paint();
      return { changed: later.some((pixel, i) => pixel !== start[i]), ready: window.originalVideo?.readyState,
        slots: Array.from(window.__frame.slots, ([id, s]) => ({ id, source: s.src, ready: s.el.readyState, error: s.el.error?.message })) };
    });
    assert(frames.ready >= 2 && frames.changed, 'existing preview must decode and draw different frames: ' + JSON.stringify({ frames, errors }));

    const invalid = await edit(call, before.version, { op: 'split_clip', id: before.clips[0].id, at: 99 });
    assert.equal(invalid.isError, true);
    const noChange = await edit(call, before.version, { op: 'trim_clip', id: before.clips[0].id, edge: 'end', by: 0.001 });
    assert.equal(noChange.isError, true, 'an engine no-op must surface as a failed edit');
    assert.equal((await inspect(call)).version, before.version);

    const realEdit = { op: 'trim_clip', id: before.clips[0].id, edge: 'end', by: 1 };
    const racing = await Promise.all([edit(call, before.version, realEdit), edit(await connect(), before.version, realEdit)]);
    const [applied] = racing.filter(result => !result.isError);
    const [stale] = racing.filter(result => result.isError);
    assert.equal(applied?.structuredContent.duration, 7);
    assert.match(stale?.content[0].text, /timeline changed/i);
    await view.getByText(/00:07\.00 · 1 clips/).waitFor();
    assert(await canvas.evaluate(el => el === window.originalCanvas && window.originalVideo === window.__frame.slots.get('V1:0').el));
    assert(await canvas.evaluate(() => window.__frame.T === 2), 'agent edit must preserve the playhead');

    await view.locator('.clip').first().click();
    const seek = view.getByLabel('Playhead');
    await seek.fill('2.50');
    await view.getByRole('button', { name: 'Split at playhead' }).click();
    await view.getByText('Edit saved.').waitFor();
    await view.getByText(/00:07\.00 · 2 clips/).waitFor();
    const after = await inspect(call);
    assert.equal(after.clips[1].start, 2.5);
    assert.equal(after.recent_manual_edits.at(-1).operation, 'split_clip');
    await page.waitForFunction(version => {
      const content = document.getElementById('context').textContent;
      return content && JSON.parse(content).version === version &&
        JSON.parse(content).recent_manual_edits.at(-1)?.operation === 'split_clip';
    }, after.version);

    await view.getByRole('button', { name: 'Fullscreen' }).click();
    await view.getByRole('button', { name: 'Exit fullscreen' }).waitFor();
    assert(await canvas.evaluate(el => el === window.originalCanvas));
    await view.getByRole('button', { name: 'Exit fullscreen' }).click();
    await page.setViewportSize({ width: 390, height: 780 });
    await view.getByRole('button', { name: 'Split at playhead' }).waitFor({ state: 'visible' });
    const layout = await view.locator('body').evaluate(body => ({
      width: innerWidth, scroll: body.scrollWidth,
      controls: [...document.querySelectorAll('#frameControls button')].map(button => button.getBoundingClientRect().right)
    }));
    assert(layout.scroll <= layout.width && layout.controls.every(right => right <= layout.width), JSON.stringify(layout));
    assert.deepEqual(errors, []);
    await browser.close();
    browser = undefined;

    const rendered = await fetch(base + '/api/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'frame_render', arguments: { project_id: after.id, quality: 'draft' } })
    }).then(r => r.json());
    assert(!rendered.isError, JSON.stringify(rendered));
    const saved = JSON.parse(await readFile(join(home, 'projects', after.id, 'project.json'), 'utf8'));
    assert.equal(saved.renders.at(-1).status, 'done');
    const output = saved.renders.at(-1).file;
    const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output]);
    assert.equal(Number(probe.stdout.trim()), 7);
    t.diagnostic('Original 8.00 s, MCP trim to 7.00 s, manual split at 2.50 s, FFmpeg export measured 7.00 s.');

    await stop(service);
    service = launch('./demo.js');
    await until(async () => (await fetch(origin)).ok, 'restarted demo');
    const reopened = await inspect(await connect());
    assert.equal(reopened.id, after.id);
    assert.deepEqual(reopened.clips, after.clips);
    assert.deepEqual(reopened.recent_manual_edits, after.recent_manual_edits);
    t.diagnostic('Browser verified decoded media, stable canvas/video identity, manual model context, fullscreen request and 390px layout. A new client after restart recovered the edit.');
  } catch (error) {
    t.diagnostic(log);
    throw error;
  } finally {
    if (browser) await browser.close();
    for (const client of clients) await client.close();
    if (service) await stop(service);
    await rm(home, { recursive: true, force: true });
  }
});
