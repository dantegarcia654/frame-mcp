// Single-owner OAuth 2.1 for the remote FRAME studio (MCP authorization spec 2025-11-25).
// FRAME is both the authorization server and the protected resource. Nobody can approve a connection
// without the one-time code that is shown only on the owner's own machine (a notification and a
// loopback-only page). Access and refresh tokens are opaque; only their SHA-256 hashes are stored.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const ACCESS_TTL = 60 * 60 * 1000;                 // 1 hour
const REFRESH_TTL = 30 * 24 * 60 * 60 * 1000;      // 30 days, rotated on every use
const CODE_TTL = 60 * 1000;                        // authorization code
const PENDING_TTL = 10 * 60 * 1000;                // time to enter the one-time code
const MAX_ATTEMPTS = 5, MAX_PENDING = 20, SCOPE = 'frame';
const DEFAULT_REDIRECTS = ['https://chatgpt.com/connector_platform_oauth_redirect', 'https://chatgpt.com/connector/oauth/', 'https://chat.openai.com/connector/oauth/'];
const DEFAULT_CIMD_HOSTS = ['chatgpt.com'];

const sha = (s) => createHash('sha256').update(s).digest('hex');
const b64url = (buf) => buf.toString('base64url');
const token = (prefix) => prefix + b64url(randomBytes(32));
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createOwnerAuth({ root, issuer, resource, redirects = DEFAULT_REDIRECTS, allowLoopbackRedirects = false, cimdHosts = DEFAULT_CIMD_HOSTS,
  notify = () => {}, now = () => Date.now(), fetchImpl = fetch, log = () => {} }) {
  if (!/^https?:\/\/[^/]+$/.test(issuer)) throw new Error('issuer must be an origin such as https://frame.example.com');
  if (resource !== issuer + '/mcp') throw new Error('resource must be <issuer>/mcp');
  const dir = path.join(root, 'auth'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'state.json');
  let state = { clients: {}, tokens: {} };
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  state.clients ||= {}; state.tokens ||= {};
  const save = () => { const t = `${file}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(state), { mode: 0o600 }); fs.renameSync(t, file); };
  const pending = new Map(), codes = new Map(), cimdCache = new Map();
  const approved = new Map();       // request id → redirect, so a double-submitted Approve repeats the redirect instead of failing
  let recentAuthorizations = [];   // timestamps: at most 6 new approval requests a minute (stops notification spam)
  const purge = () => {
    const t = now();
    for (const [k, v] of pending) if (v.exp < t) pending.delete(k);
    for (const [k, v] of codes) if (v.exp < t) codes.delete(k);
    for (const [k, v] of approved) if (v.exp < t) approved.delete(k);
    let changed = false; for (const [k, v] of Object.entries(state.tokens)) if (v.exp < t) { delete state.tokens[k]; changed = true; }
    if (changed) save();
  };

  const prm = { resource, authorization_servers: [issuer], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'FRAME' };
  const asm = { issuer, authorization_endpoint: issuer + '/oauth/authorize', token_endpoint: issuer + '/oauth/token', registration_endpoint: issuer + '/oauth/register',
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic', 'private_key_jwt'], token_endpoint_auth_signing_alg_values_supported: ['RS256', 'ES256'], scopes_supported: [SCOPE], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true };

  function redirectAllowed(uri) {
    let u; try { u = new URL(uri); } catch { return false; }
    if (u.hash) return false;
    if (allowLoopbackRedirects && u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return true;
    return u.protocol === 'https:' && redirects.some((r) => (r.endsWith('/') ? uri.startsWith(r) && uri.length > r.length : uri === r));
  }
  async function client(id) {
    if (typeof id !== 'string' || !id) return null;
    if (state.clients[id]) return state.clients[id];
    // Client ID Metadata Document (CIMD): the client_id is an HTTPS URL that describes the client.
    let u; try { u = new URL(id); } catch { return null; }
    if (u.protocol !== 'https:' || !cimdHosts.includes(u.hostname)) return null;
    const hit = cimdCache.get(id); if (hit && hit.exp > now()) return hit.client;
    const r = await fetchImpl(id, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000) });
    const text = await r.text(); if (!r.ok || text.length > 65536) return null;
    const doc = JSON.parse(text);
    if (doc.client_id !== id || !Array.isArray(doc.redirect_uris)) return null;
    const c = { client_id: id, client_name: String(doc.client_name || u.hostname).slice(0, 80), redirect_uris: doc.redirect_uris.filter((x) => typeof x === 'string'), cimd: true };
    log(`client document ${id}: name ${c.client_name}, auth ${doc.token_endpoint_auth_method || 'unspecified'}, grants ${(doc.grant_types || []).join('/') || 'unspecified'}, ${c.redirect_uris.length} redirect(s)`);
    cimdCache.set(id, { client: c, exp: now() + 10 * 60 * 1000 });
    return c;
  }
  function issue(c, scope, family = b64url(randomBytes(12))) {
    const access = token('fra_'), refresh = token('frr_'), t = now();
    state.tokens[sha(access)] = { kind: 'access', client_id: c, scope, resource, family, exp: t + ACCESS_TTL };
    state.tokens[sha(refresh)] = { kind: 'refresh', client_id: c, scope, resource, family, exp: t + REFRESH_TTL };
    save();
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope };
  }
  const revokeFamily = (family) => { for (const [k, v] of Object.entries(state.tokens)) if (v.family === family) delete state.tokens[k]; save(); };

  // ── HTTP helpers
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(body)); };
  const oerr = (res, status, error, description) => send(res, status, { error, error_description: description });
  // CSP form-action also governs the redirect that follows a form submission, so the approval form must be allowed
  // to land on the client's own callback origin (e.g. https://chatgpt.com), and nowhere else.
  const html = (res, status, body, returnTo) => { const back = returnTo ? ` ${new URL(returnTo).origin}` : ''; res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${back}; frame-ancestors 'none'` }); res.end(body); };
  async function readBody(req, max = 16384) { const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('Request too large'), { httpCode: 413 }); chunks.push(c); } return Buffer.concat(chunks).toString('utf8'); }
  async function params(req) {
    const raw = await readBody(req), type = String(req.headers['content-type'] || '');
    if (type.includes('application/json')) { const j = JSON.parse(raw || '{}'); return j && typeof j === 'object' ? j : {}; }
    return Object.fromEntries(new URLSearchParams(raw));
  }
  const page = (title, inner) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
  :root{color-scheme:light dark;font:16px system-ui,-apple-system,sans-serif}body{max-width:440px;margin:12vh auto;padding:0 20px}h1{font-size:22px;letter-spacing:.06em}
  p{line-height:1.5;color:GrayText}input{font:600 28px ui-monospace,monospace;letter-spacing:.3em;width:100%;padding:12px;text-align:center;border:1px solid GrayText;border-radius:10px;background:transparent;color:inherit}
  button{font:inherit;font-weight:600;margin-top:14px;width:100%;padding:12px;border-radius:10px;border:0;background:CanvasText;color:Canvas;cursor:pointer}.err{color:#d33}</style></head><body><h1>FRAME</h1>${inner}</body></html>`;
  function consentPage(id, p, error) {
    return page('Connect to FRAME', `<p><b>${esc(p.client_name)}</b> wants to edit video in FRAME on your computer (redirect to <b>${esc(new URL(p.redirect_uri).host)}</b>).</p>
    <p>Enter the 6-digit code shown in the FRAME notification on your computer, or on its approvals page. Never enter a code someone else sends you.</p>
    ${error ? `<p class="err">${esc(error)}</p>` : ''}<form method="post" action="/oauth/authorize"><input type="hidden" name="request" value="${esc(id)}">
    <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus aria-label="One-time code">
    <button type="submit">Approve</button></form>`);
  }
  const back = (redirectUri, q) => { const u = new URL(redirectUri); for (const [k, v] of Object.entries(q)) if (v !== undefined) u.searchParams.set(k, v); return u.toString(); };

  async function handle(req, res, url) {
    purge();
    const p = url.pathname;
    if (req.method === 'GET' && (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp')) return send(res, 200, prm), true;
    // OAuth 2.0 authorization-server metadata only: FRAME is not an OpenID Connect provider (no ID tokens), so it
    // does not answer /.well-known/openid-configuration, which clients would validate as OIDC.
    if (req.method === 'GET' && (p === '/.well-known/oauth-authorization-server' || p === '/.well-known/oauth-authorization-server/mcp')) return send(res, 200, asm), true;
    if (p === '/oauth/register') {
      if (req.method !== 'POST') return oerr(res, 405, 'invalid_request', 'POST required'), true;
      let b; try { b = await params(req); } catch { return oerr(res, 400, 'invalid_client_metadata', 'Invalid JSON'), true; }
      const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
      if (!uris.length || uris.length > 10 || !uris.every((u) => typeof u === 'string' && redirectAllowed(u))) return oerr(res, 400, 'invalid_redirect_uri', 'Every redirect_uri must be an allowed ChatGPT callback'), true;
      const method = b.token_endpoint_auth_method || 'none';
      if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method)) return oerr(res, 400, 'invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic'), true;
      if (Object.keys(state.clients).length >= 200) {
        // Never let a registration flood lock the owner out: evict the oldest client that never connected.
        const live = new Set(Object.values(state.tokens).map((t) => t.client_id));
        const idle = Object.values(state.clients).filter((c) => !live.has(c.client_id)).sort((a, b) => a.created_at - b.created_at)[0];
        if (!idle) return oerr(res, 400, 'invalid_client_metadata', 'Too many registered clients'), true;
        delete state.clients[idle.client_id];
      }
      const c = { client_id: 'frc_' + b64url(randomBytes(16)), client_name: String(b.client_name || 'MCP client').slice(0, 80), redirect_uris: uris, created_at: now(), method };
      const secret = method === 'none' ? null : token('frs_');
      if (secret) c.secret_hash = sha(secret);
      state.clients[c.client_id] = c; save(); log(`registered OAuth client ${c.client_id} (${c.client_name}, ${method})`);
      const { secret_hash, ...pub } = c;
      return send(res, 201, { ...pub, ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}), client_id_issued_at: Math.floor(c.created_at / 1000), token_endpoint_auth_method: method, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }), true;
    }
    if (p === '/oauth/authorize' && req.method === 'GET') {
      const q = Object.fromEntries(url.searchParams);
      log(`authorize: client_id ${String(q.client_id).slice(0, 120)} · redirect ${String(q.redirect_uri).slice(0, 120)} · params ${Object.keys(q).join(',')}`);
      let c; try { c = await client(q.client_id); } catch { c = null; }
      if (!c) return html(res, 400, page('FRAME', '<p class="err">Unknown client. Remove and re-add the connection.</p>')), true;
      if (!q.redirect_uri || !c.redirect_uris.includes(q.redirect_uri) || !redirectAllowed(q.redirect_uri)) return html(res, 400, page('FRAME', '<p class="err">This redirect address is not registered for the client.</p>')), true;
      const fail = (error, d) => (res.writeHead(302, { Location: back(q.redirect_uri, { error, error_description: d, state: q.state, iss: issuer }), 'Cache-Control': 'no-store' }), res.end(), true);
      if (q.response_type !== 'code') return fail('unsupported_response_type', 'response_type must be code');
      if (q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge || '')) return fail('invalid_request', 'PKCE S256 is required');
      if (q.resource && q.resource !== resource) return fail('invalid_target', 'Unknown resource');
      const scope = q.scope ? q.scope.split(' ').filter(Boolean) : [SCOPE];
      if (!scope.every((s) => s === SCOPE)) return fail('invalid_scope', `Supported scope: ${SCOPE}`);
      recentAuthorizations = recentAuthorizations.filter((t) => t > now() - 60000);
      if (pending.size >= MAX_PENDING || recentAuthorizations.length >= 6) return html(res, 429, page('FRAME', '<p class="err">Too many approvals were requested. Try again in a minute.</p>')), true;
      recentAuthorizations.push(now());
      const id = b64url(randomBytes(18)), code = String(randomInt(0, 1e6)).padStart(6, '0');
      pending.set(id, { client_id: c.client_id, client_name: c.client_name, redirect_uri: q.redirect_uri, state: q.state, code_challenge: q.code_challenge, scope: SCOPE, code, attempts: 0, created: now(), exp: now() + PENDING_TTL });
      try { notify({ code, client: c.client_name, host: new URL(q.redirect_uri).host }); } catch {}
      log(`approval requested by ${c.client_name}: one-time code ${code} (expires in 10 min; enter it only if you started this connection)`);
      return html(res, 200, consentPage(id, pending.get(id)), q.redirect_uri), true;
    }
    if (p === '/oauth/authorize' && req.method === 'POST') {
      let b; try { b = await params(req); } catch { return html(res, 400, page('FRAME', '<p class="err">Invalid form.</p>')), true; }
      const done = approved.get(String(b.request || ''));
      if (done) { res.writeHead(302, { Location: done.location, 'Cache-Control': 'no-store' }); res.end(); return true; }
      const r = pending.get(String(b.request || ''));
      if (!r) return html(res, 400, page('FRAME', '<p class="err">This approval expired. Start the connection again from ChatGPT.</p>')), true;
      if (!/^\d{6}$/.test(String(b.code || '')) || !same(b.code, r.code)) {
        r.attempts++;
        if (r.attempts >= MAX_ATTEMPTS) { pending.delete(String(b.request)); log('approval locked after too many wrong codes'); return html(res, 403, page('FRAME', '<p class="err">Too many wrong codes. Start the connection again from ChatGPT.</p>')), true; }
        return html(res, 400, consentPage(String(b.request), r, `That code is not right (${MAX_ATTEMPTS - r.attempts} tries left).`), r.redirect_uri), true;
      }
      pending.delete(String(b.request));
      const code = b64url(randomBytes(32));
      codes.set(code, { client_id: r.client_id, redirect_uri: r.redirect_uri, code_challenge: r.code_challenge, scope: r.scope, exp: now() + CODE_TTL });
      log(`connection approved for ${r.client_name}; returning to ${new URL(r.redirect_uri).host}`);
      const location = back(r.redirect_uri, { code, state: r.state, iss: issuer });
      approved.set(String(b.request), { location, exp: now() + 2 * 60 * 1000 });
      res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' }); res.end(); return true;
    }
    if (p === '/oauth/token') {
      if (req.method !== 'POST') return oerr(res, 405, 'invalid_request', 'POST required'), true;
      let b; try { b = await params(req); } catch { log('token request refused: unreadable body'); return oerr(res, 400, 'invalid_request', 'Invalid body'), true; }
      log(`token request: grant ${b.grant_type || '?'}, fields ${Object.keys(b).filter((k) => !/secret|assertion|verifier|code|token/.test(k)).join(',')}${b.client_assertion ? ', client_assertion' : ''}${req.headers.authorization ? ', Authorization header' : ''}`);
      const refuse = (status, error, why) => { log(`token request refused: ${why}`); return oerr(res, status, error, why), true; };
      const basic = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.headers.authorization || '');
      if (basic) { const [id, sec] = Buffer.from(basic[1], 'base64').toString('utf8').split(':').map((x) => decodeURIComponent(x || '')); b.client_id ||= id; b.client_secret ||= sec; }
      const reg = state.clients[b.client_id];
      if (reg?.secret_hash && !(typeof b.client_secret === 'string' && same(sha(b.client_secret), reg.secret_hash))) return refuse(401, 'invalid_client', 'Client authentication failed');
      if (b.resource && b.resource !== resource) return refuse(400, 'invalid_target', `Unknown resource ${String(b.resource).slice(0, 120)}`);
      if (b.grant_type === 'authorization_code') {
        const c = codes.get(String(b.code || '')); codes.delete(String(b.code || ''));
        if (!c || c.exp < now()) return refuse(400, 'invalid_grant', 'Code expired or already used');
        // OAuth 2.1: client_id may be omitted (e.g. private_key_jwt) and redirect_uri may be omitted; the code is
        // already bound to the client and redirect it was issued for, and PKCE proves the caller started the flow.
        if (b.client_id !== undefined && b.client_id !== c.client_id) return refuse(400, 'invalid_grant', 'client_id does not match the code');
        if (b.redirect_uri !== undefined && b.redirect_uri !== c.redirect_uri) return refuse(400, 'invalid_grant', 'redirect_uri does not match the code');
        if (typeof b.code_verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(b.code_verifier) || !same(b64url(createHash('sha256').update(b.code_verifier).digest()), c.code_challenge)) return refuse(400, 'invalid_grant', 'PKCE verification failed');
        log(`${state.clients[c.client_id]?.client_name || c.client_id} connected (access token issued)`);
        return send(res, 200, issue(c.client_id, c.scope)), true;
      }
      if (b.grant_type === 'refresh_token') {
        const h = sha(String(b.refresh_token || '')), t = state.tokens[h];
        if (!t || t.kind !== 'refresh' || t.exp < now() || (b.client_id && b.client_id !== t.client_id)) {
          if (t?.kind === 'refresh' && t.used) revokeFamily(t.family); // a reused refresh token means it leaked: revoke the whole grant
          return refuse(400, 'invalid_grant', 'Refresh token expired or revoked');
        }
        if (t.used) { revokeFamily(t.family); return refuse(400, 'invalid_grant', 'Refresh token already used (grant revoked)'); }
        t.used = true; t.exp = Math.min(t.exp, now() + 60 * 1000);
        return send(res, 200, issue(t.client_id, t.scope, t.family)), true;
      }
      return refuse(400, 'unsupported_grant_type', `Unsupported grant ${String(b.grant_type).slice(0, 40)}`);
    }
    return false;
  }

  // Resource-server side: every /mcp request must carry a valid, unexpired access token for this resource.
  function verify(req) {
    const m = /^Bearer ([A-Za-z0-9_-]{20,})$/.exec(req.headers.authorization || '');
    if (!m) return null;
    const t = state.tokens[sha(m[1])];
    if (!t || t.kind !== 'access' || t.exp < now() || t.resource !== resource || t.scope !== SCOPE) return null;
    return { client_id: t.client_id, scope: t.scope };
  }
  function challenge(res, error = 'invalid_token') {
    res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'WWW-Authenticate': `Bearer realm="FRAME", resource_metadata="${issuer}/.well-known/oauth-protected-resource", scope="${SCOPE}"${error ? `, error="${error}"` : ''}` });
    res.end(JSON.stringify({ error: error || 'unauthorized' }));
  }
  const pendingList = () => { purge(); return [...pending.values()].map((p) => ({ client: p.client_name, redirect_host: new URL(p.redirect_uri).host, code: p.code, expires_in_s: Math.round((p.exp - now()) / 1000), attempts: p.attempts })); };
  const connections = () => { purge(); const fam = new Map(); for (const t of Object.values(state.tokens)) if (t.kind === 'refresh' && !t.used) fam.set(t.family, { client: state.clients[t.client_id]?.client_name || t.client_id, expires: new Date(t.exp).toISOString() }); return [...fam.values()]; };
  const revokeAll = () => { state.tokens = {}; save(); pending.clear(); codes.clear(); log('all FRAME connections revoked'); };
  return { handle, verify, challenge, pendingList, connections, revokeAll, metadata: { prm, asm }, SCOPE };
}
