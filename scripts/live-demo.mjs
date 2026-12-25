#!/usr/bin/env node
// One-command live demo: synthesize the pile, run the 7-bot crew, cached-export, ffprobe.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.FRAME_PORT || '4747';
const base = `http://127.0.0.1:${port}`;
const outDir = process.env.FRAME_DEMO_OUT || path.join(root, 'demo', 'lego');
fs.mkdirSync(outDir, { recursive: true });

async function ping() {
  try { return await (await fetch(`${base}/api/ping`)).json(); } catch { return null; }
}

if (!(await ping())) {
  const child = spawn(process.execPath, [path.join(root, 'bin/frame.js'), 'serve'], {
    stdio: 'ignore', detached: true, env: { ...process.env, FRAME_NO_OPEN: process.env.FRAME_NO_OPEN || '1' },
  });
  child.unref();
  for (let i = 0; i < 50 && !(await ping()); i++) await new Promise((r) => setTimeout(r, 120));
}
if (!(await ping())) throw new Error(`Frame did not start on ${base}`);

const call = async (name, args = {}) => {
  const r = await (await fetch(`${base}/api/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, arguments: args }) })).json();
  const text = (r.content || []).map((c) => c.text || '').join('\n');
  if (r.isError) throw new Error(text || ` ${name} failed`);
  return text;
};

console.log(`Frame live at ${base}`);
const demo = await call('frame_demo', { run_crew: true, render: false, pace: Number(process.env.FRAME_PACE ?? 80) });
console.log(demo);

const t0 = Date.now();
const first = await call('frame_render', { quality: 'draft', cache: true, loudnorm: true, output_dir: outDir });
const firstMs = Date.now() - t0;
const file = first.match(/Rendered: (.+)/)?.[1];
console.log(first);
console.log(`Initial cached draft: ${firstMs} ms`);

await call('frame_edit', { ops: [{ op: 'style_text', track: 'T1', all: true, style: { size: 0.072 } }], summary: 'Title tweak before cached re-export', agent: 'Design' });
const t1 = Date.now();
const second = await call('frame_render', { quality: 'draft', cache: true, loudnorm: true, output_dir: outDir });
const secondMs = Date.now() - t1;
console.log(second);
console.log(`Cached re-export after caption tweak: ${secondMs} ms`);
console.log(`Speedup: ${firstMs && secondMs ? (firstMs / secondMs).toFixed(2) : '?'}×`);

if (file) {
  const { spawnSync } = await import('node:child_process');
  const ff = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height', '-of', 'json', file], { encoding: 'utf8' });
  console.log(ff.stdout || ff.stderr);
  fs.writeFileSync(path.join(outDir, 'benchmark.json'), JSON.stringify({ file, firstMs, secondMs, speedup: firstMs / secondMs, probe: JSON.parse(ff.stdout || '{}') }, null, 2));
}
console.log(`Open ${base} and press Run Multi-Bot Demo to watch it again.`);
