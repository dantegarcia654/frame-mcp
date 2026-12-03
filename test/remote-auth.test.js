// OAuth as ChatGPT actually connects: a Client ID Metadata Document (client_id is an https://chatgpt.com/… URL),
// the ChatGPT redirect, PKCE, the one-time code, a double-submitted Approve, and the token exchange.
// node --test test/remote-auth.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { createOwnerAuth } from '../src/remote-auth.js';

const CLIENT = 'https://chatgpt.com/oauth/cb_test123/client.json', REDIRECT = 'https://chatgpt.com/connector/oauth/cb_test123';
const b64 = (b) => b.toString('base64url');

test('ChatGPT-style CIMD client: approve (twice), exchange once, use the token', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-auth-'));
  const codes = [], fetched = [];
  const fetchImpl = async (url) => { fetched.push(url); return { ok: true, text: async () => JSON.stringify({ client_id: CLIENT, client_name: 'ChatGPT', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }) }; };
  const server = http.createServer(async (req, res) => { if (!(await auth.handle(req, res, new URL(req.url, base)))) { const ok = auth.verify(req); res.writeHead(ok ? 200 : 401); res.end(); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = createOwnerAuth({ root, issuer: base, resource: `${base}/mcp`, notify: ({ code }) => codes.push(code), fetchImpl });
  try {
    const verifier = b64(randomBytes(32)), challenge = b64(createHash('sha256').update(verifier).digest());
    const q = new URLSearchParams({ response_type: 'code', client_id: CLIENT, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', resource: `${base}/mcp`, scope: 'frame' });
    const consent = await fetch(`${base}/oauth/authorize?${q}`), page = await consent.text();
    assert.deepEqual(fetched, [CLIENT], 'the client metadata document is fetched from chatgpt.com');
    // Browsers apply form-action to the redirect after Approve: it must allow the ChatGPT callback origin, and only it.
    assert.match(consent.headers.get('content-security-policy'), /form-action 'self' https:\/\/chatgpt\.com;/);
    assert.match(page, /<b>ChatGPT<\/b> wants to edit video/);
    const request = /name="request" value="([^"]+)"/.exec(page)[1];
    const approve = () => fetch(`${base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request, code: codes[0] }) });
    const [first, second] = await Promise.all([approve(), approve()]); // Enter + click at the same moment
    assert.equal(first.status, 302); assert.equal(second.status, 302);
    assert.equal(first.headers.get('location'), second.headers.get('location'));
    const back = new URL(first.headers.get('location'));
    assert.equal(back.origin + back.pathname, REDIRECT); assert.equal(back.searchParams.get('state'), 'xyz'); assert.equal(back.searchParams.get('iss'), base);
    const token = (code) => fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: CLIENT, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${base}/mcp` }) });
    const t = await token(back.searchParams.get('code'));
    assert.equal(t.status, 200);
    const { access_token } = await t.json();
    assert.equal((await token(back.searchParams.get('code'))).status, 400, 'the code still works only once');
    assert.equal((await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${access_token}` } })).status, 200);
    // OAuth 2.1 clients may leave client_id (private_key_jwt) and redirect_uri out of the token request.
    const page2 = await (await fetch(`${base}/oauth/authorize?${q}`)).text();
    const request2 = /name="request" value="([^"]+)"/.exec(page2)[1];
    const back2 = new URL((await fetch(`${base}/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ request: request2, code: codes[1] }) })).headers.get('location'));
    const minimal = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: back2.searchParams.get('code'), code_verifier: verifier, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: 'x.y.z' }) });
    assert.equal(minimal.status, 200, await minimal.clone().text());
    // Another redirect for the same client is refused before any code is shown.
    const wrong = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ ...Object.fromEntries(q), redirect_uri: 'https://chatgpt.com/elsewhere' })}`);
    assert.equal(wrong.status, 400); assert.equal(codes.length, 2);
  } finally { server.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
