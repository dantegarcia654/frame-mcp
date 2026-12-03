import { buildStudio } from './studio-bundle.js';
// `frame remote`: run the FRAME remote studio on this computer for ChatGPT (or any remote MCP host).
//   • an isolated Frame engine (its own data folder and port — the local Frame app is untouched)
//   • the remote MCP server with single-owner OAuth on 127.0.0.1:<port>
//   • a loopback-only approvals page that shows the one-time connection codes
//   • optionally a Cloudflare quick tunnel that gives it a public HTTPS address
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VERSION } from './util.js';
import { createRemoteStudio } from './remote-studio.js';
import { createOwnerAuth } from './remote-auth.js';
import { createInbox } from './remote-inbox.js';
import { createSkills } from './remote-skills.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function engineClient({ port, home, env = {} }) {
  const base = `http://127.0.0.1:${port}`;
  const ping = async () => { try { const r = await fetch(`${base}/api/ping`, { signal: AbortSignal.timeout(1500) }); return r.ok ? await r.json() : null; } catch { return null; } };
  let child = null;
  async function ensure() {
    let p = await ping();
    // Reuse a running engine only if it is this version AND uses this data folder; never edit in someone else's.
    if (p && p.name === 'frame' && p.version === VERSION && p.home === home) return p;
    if (p) throw new Error(`Port ${port} is used by ${p.name === 'frame' ? `another FRAME engine (${p.version}${p.home ? `, data ${p.home}` : ''})` : 'another program'}; stop it or choose another port with --engine-port`);
    child = spawn(process.execPath, [path.join(REPO, 'bin', 'frame.js'), 'serve'], { stdio: 'ignore',
      env: { ...process.env, ...env, FRAME_PORT: String(port), FRAME_HOME: home, FRAME_NO_OPEN: '1', FRAME_DECISIONS: 'off', FRAME_PACE: '0' } });
    process.once('exit', () => child?.kill('SIGTERM')); // the engine lives only as long as `frame remote`
    for (let i = 0; i < 200; i++) { await sleep(150); p = await ping(); if (p) return p; }
    throw new Error(`The FRAME engine did not start on ${base}`);
  }
  async function call(name, args) {
    await ensure();
    const r = await fetch(`${base}/api/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, arguments: args }) });
    return r.json();
  }
  const stop = () => { if (child) child.kill('SIGTERM'); };
  return { ensure, call, stop, base };
}

export function resizeImage(data, size = 256) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease`, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'], { input: Buffer.from(data, 'base64'), maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout.length) throw new Error('Thumbnail conversion failed');
  return r.stdout.toString('base64');
}

function macNotify({ code, client }) {
  if (process.platform !== 'darwin') return;
  // Values are passed as argv, never interpolated into the script.
  spawn('osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "FRAME connection code" subtitle (item 2 of argv) sound name "Glass"', '-e', 'end run',
    `Enter ${code} to approve. Ignore it if you did not just connect FRAME.`, `${String(client).slice(0, 60)} wants to edit with FRAME`], { stdio: 'ignore' }).unref();
}

// Readiness is checked against trycloudflare.com's own (authoritative) name servers, which never cache "no such
// host": asking a recursive resolver early would cache that answer for a minute, and this computer's resolver
// would then fail to open the approval page. Quick-tunnel names can take several minutes to be published.
const publicDns = new dns.promises.Resolver(); publicDns.setServers(['1.1.1.1', '8.8.8.8']);
let authority = null;
async function authoritative() {
  if (authority) return authority;
  const r = new dns.promises.Resolver();
  try { const ns = await publicDns.resolveNs('trycloudflare.com'); const ips = (await Promise.all(ns.slice(0, 3).map((n) => publicDns.resolve4(n).catch(() => [])))).flat(); if (ips.length) { r.setServers(ips); return (authority = r); } } catch {}
  return publicDns;
}
async function probeOnce(url, timeoutMs = 6000) {
  const u = new URL(url);
  let ips; try { ips = await (await authoritative()).resolve4(u.hostname); } catch { return { status: 0, dns: false }; }
  const status = await new Promise((resolve) => {
    const req = https.get({ host: u.hostname, path: u.pathname, servername: u.hostname, timeout: timeoutMs, headers: { Host: u.host },
      lookup: (host, opts, cb) => (opts?.all ? cb(null, ips.map((address) => ({ address, family: 4 }))) : cb(null, ips[0], 4)) },
    (res) => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => { req.destroy(); resolve(0); }); req.on('error', () => resolve(0));
  });
  return { status, dns: true };
}

// One Cloudflare quick tunnel; resolves once its public address answers.
function startTunnelOnce(port, { log, readyPath, timeoutMs, originOptional }) {
  return new Promise((resolve, reject) => {
    const child = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    process.once('exit', () => child.kill()); // never leave a public tunnel open after `frame remote` exits
    let done = false, url = null, registered = false, probing = false, tail = [];
    const finish = (err, value) => { if (done) return; done = true; clearTimeout(timer); if (err) { child.kill(); reject(err); } else resolve(value); };
    const timer = setTimeout(() => finish(new Error(url ? `Cloudflare did not publish ${url} within ${timeoutMs / 60000} min` : 'cloudflared did not report a public URL')), timeoutMs);
    async function probe() {
      if (probing || !url || !registered) return; probing = true;
      const t0 = Date.now(); let said = 0;
      while (!done) {
        const r = await probeOnce(url + readyPath);
        // 530 = Cloudflare has no route to the tunnel yet. A standalone tunnel is ready once routed, even before FRAME runs (502).
        if (r.status && (r.status < 500 || (originOptional && r.status !== 530))) return finish(null, { url, child });
        const waited = Math.round((Date.now() - t0) / 1000);
        if (waited - said >= 30) { said = waited; log(`still waiting for Cloudflare to ${r.dns ? 'route' : 'publish'} the address (${waited}s; quick tunnels can take a few minutes)`); }
        await sleep(3000);
      }
    }
    const scan = (b) => {
      const s = String(b); tail = [...tail, ...s.split('\n').filter(Boolean)].slice(-6);
      if (!url) { const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(s); if (m) { url = m[0]; log(`tunnel address ${url} (waiting until it answers)`); } }
      if (/Registered tunnel connection/.test(s)) registered = true;
      probe();
    };
    child.stdout.on('data', scan); child.stderr.on('data', scan);
    child.on('error', (e) => finish(new Error(`cloudflared could not start: ${e.message}`)));
    child.on('exit', (c) => { if (!done) finish(new Error(`cloudflared exited (${c}):\n${tail.join('\n')}`)); else log('cloudflared tunnel stopped'); });
  });
}

// Keep one tunnel while Cloudflare publishes its name (restarting would only start over with a new name);
// start a fresh one only if cloudflared dies or the name never appears.
export async function startTunnel(port, { log = console.log, readyPath = '/', timeoutMs = 6 * 60 * 1000, attempts = 2, originOptional = false } = {}) {
  let last;
  for (let i = 1; i <= attempts; i++) {
    try { return await startTunnelOnce(port, { log, readyPath, timeoutMs, originOptional }); }
    catch (e) { last = e; if (/could not start/.test(e.message)) break; log(`tunnel attempt ${i} failed (${e.message.split('\n')[0]})${i < attempts ? '; starting a new one' : ''}`); }
  }
  throw last;
}

function approvalsServer({ auth, port, publicUrl }) {
  const server = http.createServer(async (req, res) => {
    // Loopback only, and refuse DNS-rebinding hosts.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(403); return res.end(); }
    if (req.method === 'POST' && req.url === '/revoke') {
      if (req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin)) { res.writeHead(403); return res.end(); }
      auth.revokeAll(); res.writeHead(303, { Location: '/' }); return res.end();
    }
    const pending = auth.pendingList(), conns = auth.connections();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
    res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>FRAME approvals</title><style>:root{color-scheme:light dark;font:16px system-ui}body{max-width:620px;margin:8vh auto;padding:0 20px}code{font:700 34px ui-monospace,monospace;letter-spacing:.25em}li{margin:14px 0}p{color:GrayText}button{font:inherit;padding:8px 14px}</style>
<h1>FRAME · connection approvals</h1><p>This page is only reachable from this computer. Enter a code in the FRAME approval window only if you just started the connection yourself.</p>
<h2>Waiting for approval</h2>${pending.length ? `<ul>${pending.map((p) => `<li><code>${esc(p.code)}</code><br>${esc(p.client)} → ${esc(p.redirect_host)} · expires in ${p.expires_in_s}s · ${p.attempts} wrong tries</li>`).join('')}</ul>` : '<p>Nothing waiting.</p>'}
<h2>Connected</h2>${conns.length ? `<ul>${conns.map((c) => `<li>${esc(c.client)} · until ${esc(c.expires)}</li>`).join('')}</ul><form method="post" action="/revoke"><button>Disconnect everything</button></form>` : '<p>No connections.</p>'}
<p>MCP server: <b>${esc(publicUrl)}/mcp</b></p>`);
  });
  server.listen(port, '127.0.0.1');
  return server;
}

export async function startRemote(o = {}) {
  const log = o.log || ((s) => console.log(`[frame remote] ${s}`));
  const root = path.resolve(o.root || process.env.FRAME_REMOTE_ROOT || path.join(os.homedir(), '.frame-remote'));
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const port = Number(o.port || process.env.FRAME_REMOTE_PORT || 4777), approvalsPort = Number(o.approvalsPort || port + 1), enginePort = Number(o.enginePort || process.env.FRAME_REMOTE_ENGINE_PORT || 4787);
  const home = path.join(root, 'engine');
  const engine = engineClient({ port: enginePort, home, env: { FRAME_WORKFLOWS_DIR: path.join(root, 'workflows'), ...o.engineEnv } });
  await engine.ensure();
  // Listen first (the tunnel needs something to reach), then hand requests to the studio once it exists:
  // the studio's OAuth issuer is the public address, which a quick tunnel only knows after it starts.
  let studio = null;
  const front = http.createServer((req, res) => { if (studio) return studio.emit('request', req, res); res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('FRAME is starting\n'); });
  front.requestTimeout = 0;
  await new Promise((r, j) => front.once('error', j).listen(port, '127.0.0.1', r));
  let publicUrl = (o.publicUrl || process.env.FRAME_REMOTE_PUBLIC_URL || '').replace(/\/+$/, '');
  let tunnel = null;
  try { if (!publicUrl && o.tunnel === 'cloudflare') { tunnel = await startTunnel(port, { log }); publicUrl = tunnel.url; } }
  catch (e) { front.close(); engine.stop(); throw e; }
  if (!publicUrl) publicUrl = `http://127.0.0.1:${port}`;
  const auth = createOwnerAuth({ root, issuer: publicUrl, resource: publicUrl + '/mcp', notify: o.notify || macNotify, allowLoopbackRedirects: !!o.allowLoopbackRedirects, log });
  const inboxDir = o.inboxDir || process.env.FRAME_INBOX_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'FrameInbox');
  const skillDirs = [path.join(REPO, 'skills'), path.join(root, 'skills'), path.join(root,'workflows','skills'), ...String(o.skillsDirs || process.env.FRAME_SKILLS_DIRS || '').split(path.delimiter).filter(Boolean)];
  studio = createRemoteStudio({
    root, publicUrl, auth, token: o.token || process.env.FRAME_REMOTE_TOKEN, callEngine: engine.call,
    readProject: (id) => JSON.parse(fs.readFileSync(path.join(home, 'projects', id, 'project.json'), 'utf8')), projectsDir: path.join(home, 'projects'),
    appHtml: buildStudio(REPO), resizeImage,
    inbox: createInbox({ dir: inboxDir }), skills: createSkills({ dirs: skillDirs, log }), log,
  });
  const approvals = approvalsServer({ auth, port: approvalsPort, publicUrl });
  log(`FRAME ${VERSION} remote studio`);
  log(`MCP server URL:   ${publicUrl}/mcp`);
  log(`Approvals (this computer only): http://127.0.0.1:${approvalsPort}`);
  log(`Engine: ${engine.base} · data ${home}`);
  const stop = () => { front.close(); front.closeAllConnections?.(); approvals.close(); tunnel?.child.kill(); engine.stop(); };
  return { publicUrl, port, approvalsPort, enginePort, root, stop, auth, engine };
}

export async function main(args) {
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  let r;
  try { r = await startRemote({ tunnel: opt('--tunnel') || (args.includes('--public-url') ? undefined : 'cloudflare'), publicUrl: opt('--public-url'), port: opt('--port'), enginePort: opt('--engine-port'), root: opt('--root') }); }
  catch (e) { console.error(`\n[frame remote] could not start: ${e.message}`); process.exit(1); }
  console.log(`\nIn ChatGPT: chatgpt.com/plugins → + → Add custom MCP server → URL ${r.publicUrl}/mcp → Authentication: OAuth.\nWhen asked, enter the code from the FRAME notification (also at http://127.0.0.1:${r.approvalsPort}).\nPress Ctrl-C to stop.`);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { r.stop(); process.exit(0); });
}

// `frame tunnel`: a public address that outlives `frame remote` restarts, so ChatGPT never needs re-adding.
//   frame tunnel                  (then, in another terminal)  frame remote --public-url <the printed address>
export async function tunnelMain(args) {
  const i = args.indexOf('--port'), port = Number(i >= 0 ? args[i + 1] : 4777);
  let t;
  try { t = await startTunnel(port, { log: (s) => console.log(`[frame tunnel] ${s}`), originOptional: true }); }
  catch (e) { console.error(`\n[frame tunnel] could not start: ${e.message}`); process.exit(1); }
  console.log(`\n[frame tunnel] ${t.url} → 127.0.0.1:${port}\nNow run:  node bin/frame.js remote --public-url ${t.url}\nKeep this running; restart FRAME as often as you like. Ctrl-C closes the public address.`);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { t.child.kill(); process.exit(0); });
}
