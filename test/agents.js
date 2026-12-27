// Two MCP sessions, a human, undo and pause on one Frame service. Also checks that captions can be drawn.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-agents-'));
const env = { ...process.env, FRAME_PORT: '4792', FRAME_HOME: path.join(tmp, 'home'), FRAME_NO_OPEN: '1', FRAME_PACE: '0',
  FRAME_PROFILES: path.join(tmp, 'profiles'), FRAME_DECISIONS: 'off' };
const base = 'http://127.0.0.1:4792';
let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); if (!cond) failed++; };

const clip = path.join(tmp, 'clip.mp4');
spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*440*t)*lt(mod(t,2),1.2)':d=6", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);

function startMcp() {
  const child = spawn(process.execPath, [path.join(root, 'bin/frame.js'), 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let nextId = 1;
  const pending = new Map();
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.id != null && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); } }, 60000);
  });
  const ready = rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agents-test', version: '0' } })
    .then(() => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'));
  const call = async (name, args = {}) => {
    await ready;
    const m = await rpc('tools/call', { name, arguments: args });
    const result = m.result || {};
    return { ...result, text: (result.content || []).map((c) => c.text || '').join('\n') };
  };
  const close = () => { try { child.stdin.end(); child.kill(); } catch {} };
  return { call, close };
}

const daemon = spawn(process.execPath, [path.join(root, 'bin/frame.js'), 'serve'], { env, stdio: 'ignore' });
for (let i = 0; i < 40; i++) { try { await fetch(`${base}/api/ping`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }

const ui = (b) => fetch(`${base}/api/ui`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const httpCall = async (name, args = {}) => {
  const r = await (await fetch(`${base}/api/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, arguments: args }) })).json();
  return { ...r, text: (r.content || []).map((c) => c.text || '').join('\n') };
};

const A = startMcp(), B = startMcp();
try {
  let r = await A.call('frame_start', { name: 'Agent A project', aspect: '16:9' });
  const pidA = r.text.match(/\((p_\w+)\)/)?.[1];
  ok('MCP session A starts a project', !!pidA && /Agent A project/.test(r.text));

  r = await B.call('frame_start', { name: 'Agent B project', aspect: '16:9' });
  const pidB = r.text.match(/\((p_\w+)\)/)?.[1];
  ok('a second MCP session can start its own project', !!pidB && pidB !== pidA);

  r = await A.call('frame_import', { paths: [clip], prepare: false });
  ok('session A still imports into its own project after B started another', /Agent A project/.test(r.text) && /a1 · video/.test(r.text), r.text.split('\n')[0]);
  r = await A.call('frame_state');
  ok('session A state stays on project A', r.text.includes(pidA) && /clip\.mp4/.test(r.text));
  r = await B.call('frame_state');
  ok('session B state stays on project B and does not see A\'s import', r.text.includes(pidB) && !/clip\.mp4/.test(r.text));

  r = await B.call('frame_start', { project_id: pidA });
  ok('session B can join project A by project_id', r.text.includes(pidA));
  r = await A.call('frame_edit', { ops: [{ op: 'add_clip', asset: 'a1' }] });
  const clipId = r.text.match(/\[(c_\w+)\]/)?.[1];
  ok('joined agents share one timeline', !!clipId && /clip\.mp4/.test(r.text));

  await ui({ action: 'message', text: 'Make the title shorter', project: pidA });
  const aMsg = await A.call('frame_note', { text: 'A checking in', kind: 'note' });
  const bMsg = await B.call('frame_note', { text: 'B checking in', kind: 'note' });
  ok('both MCP sessions receive the same human message', /Make the title shorter/.test(aMsg.text) && /Make the title shorter/.test(bMsg.text));
  const aAgain = await A.call('frame_state');
  ok('a session does not see the same human message twice', !/Make the title shorter/.test(aAgain.text));

  await ui({ action: 'ops', project: pidA, ops: [{ op: 'add_text', text: 'HAND EDIT', start: 0, duration: 1 }] });
  const aHand = await A.call('frame_state');
  const bHand = await B.call('frame_state');
  ok('both sessions are told about a manual edit', /HAND EDIT/.test(aHand.text) && /manual edit/.test(aHand.text) && /manual edit/.test(bHand.text));

  await ui({ action: 'pause', project: pidA });
  const aPause = await A.call('frame_edit', { ops: [{ op: 'add_text', text: 'NOPE', start: 1, duration: 1 }] });
  const bPause = await B.call('frame_edit', { ops: [{ op: 'add_text', text: 'NOR THIS', start: 1, duration: 1 }] });
  ok('pause blocks both agents and both see the pause notice', /Not applied/.test(aPause.text) && /PAUSED/.test(aPause.text) && /Not applied/.test(bPause.text) && /PAUSED/.test(bPause.text));
  await ui({ action: 'resume', project: pidA });
  const aResume = await A.call('frame_note', { text: 'A after resume', kind: 'note' });
  const bResume = await B.call('frame_note', { text: 'B after resume', kind: 'note' });
  ok('both sessions see resume', /RESUME/.test(aResume.text) && /RESUME/.test(bResume.text));

  await B.call('frame_edit', { agent: 'Captions', summary: 'B adds a title', ops: [{ op: 'add_text', text: 'FROM B', start: 1.2, duration: 1 }] });
  r = await A.call('frame_history', { action: 'undo' });
  ok('undo names whose batch was undone', /Undid Captions's B adds a title/.test(r.text) && !/FROM B/.test(r.text), r.text.split('\n')[0]);

  r = await A.call('frame_edit', { ops: [{ op: 'add_text', text: 'HHHH', start: 0, duration: 1, style: { size: 0.2, color: '#ffffff', y: 0.5 } }] });
  r = await A.call('frame_view', { t: 0.2 });
  ok('captions are drawn for an MCP agent with no window open', r.content?.some((c) => c.type === 'image') && !/NOT in these frames/.test(r.text) && !/did not finish drawing text/.test(r.text), r.text.match(/⚠.*/)?.[0] || '');

  await ui({ action: 'message', text: 'legacy caller message', project: pidA });
  r = await httpCall('frame_state', { project_id: pidA });
  const r2 = await httpCall('frame_state', { project_id: pidA });
  ok('a caller without an MCP session still sees a human message once', /legacy caller message/.test(r.text) && !/legacy caller message/.test(r2.text));
} finally {
  A.close(); B.close();
  daemon.kill();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
