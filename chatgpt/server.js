import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { BASE, VERSION } from '../src/util.js';

const projectId = process.env.FRAME_CHATGPT_PROJECT;
const origin = new URL(process.env.FRAME_CHATGPT_ORIGIN || 'http://localhost:3000').origin;
const port = Number(process.env.FRAME_CHATGPT_PORT || 3000);
const demo = process.env.FRAME_CHATGPT_DEMO === '1';
if (!/^p_[a-z0-9]+$/.test(projectId || '')) throw new Error('Set FRAME_CHATGPT_PROJECT to an existing project ID.');
if (!origin.startsWith('https:') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
  throw new Error('Use an HTTPS FRAME_CHATGPT_ORIGIN for remote media.');
}

const panel = await readFile(new URL('./dist/editor.html', import.meta.url), 'utf8');
const demoPage = demo && await readFile(new URL('./dist/demo.html', import.meta.url), 'utf8');
const demoScript = demo && await readFile(new URL('./dist/demo-host.js', import.meta.url));
const resourceUri = 'ui://frame/editor-v1.html';
const displayModes = ['inline', 'fullscreen'];

async function frame(path, body) {
  const response = await fetch(BASE + path, {
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('The FRAME daemon could not load this project.');
  return response.json();
}

async function projectState() {
  const p = await frame('/api/chatgpt-project/' + projectId);
  if (p.saveError) throw new Error('The FRAME daemon could not save the project. Check its storage before retrying.');
  const { id, name, version, duration, fps, width, height, tracks, trackLabels, clips, markers, assets, paused } = p;
  const preview = {
    id, name, version, duration, fps, width, height, tracks, trackLabels, clips, markers,
    assets: Object.fromEntries(Object.values(assets).map(a => [
      a.id, { id: a.id, name: a.name, kind: a.kind, duration: a.duration, width: a.width, height: a.height, thumbs: a.thumbs,
        hasEnv: a.hasEnv, cutout: a.cutout && { version: a.cutout.version } }
    ]))
  };
  const summary = {
    id, name, version, duration, fps, paused,
    clips: clips.map(c => ({
      id: c.id, label: c.label || assets[c.asset]?.name || c.kind, kind: c.kind,
      track: c.track, start: c.start, in: c.in, out: c.out, speed: c.speed
    })),
    recent_manual_edits: p.feed.filter(e => e.actor === 'user' && e.kind === 'op').slice(-5)
      .map(e => ({ operation: e.op, text: e.text, clip_ids: e.clipIds }))
  };
  return { preview, summary };
}

function result(state, content = []) {
  return { content, structuredContent: state.summary, _meta: { project: state.preview, mediaOrigin: origin } };
}

const inputSchema = z.strictObject({
  expected_version: z.number().int().nonnegative().describe('Current project version from frame_inspect.'),
  operation: z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('trim_clip'), id: z.string(), edge: z.enum(['start', 'end']),
      by: z.number().positive().describe('Timeline seconds to remove from the chosen edge.') }),
    z.strictObject({ op: z.literal('split_clip'), id: z.string(),
      at: z.number().nonnegative().describe('Absolute timeline time in seconds.') })
  ])
});

const readOnly = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
const text = (text) => [{ type: 'text', text }];

function createMcpServer() {
  const server = new McpServer({ name: 'frame-chatgpt-prototype', title: 'FRAME', version: VERSION }, {
    instructions: 'Inspect the current FRAME timeline before editing. Use its clip IDs and version. Re-inspect after a version conflict. The open editor reads the same project.'
  });
  registerAppResource(server, 'FRAME editing panel', resourceUri, {}, async () => ({
    contents: [{
      uri: resourceUri, mimeType: RESOURCE_MIME_TYPE, text: panel,
      _meta: {
        ui: { csp: { connectDomains: [origin], resourceDomains: [origin] } },
        'openai/ui': { availableDisplayModes: displayModes, preferredDisplayMode: 'inline' }
      }
    }]
  }));
  registerAppTool(server, 'frame_open_editor', {
    title: 'Open FRAME editor', description: 'Open the active FRAME project in the video editor.',
    annotations: readOnly,
    _meta: { ui: { resourceUri }, 'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] } }
  }, async () => result(await projectState()));
  server.registerTool('frame_inspect', {
    title: 'Inspect FRAME timeline', description: 'Read the current version, clips, and latest manual edits.',
    annotations: readOnly
  }, async () => {
    const { summary } = await projectState();
    return { content: [], structuredContent: summary };
  });
  registerAppTool(server, 'frame_editor_state', {
    description: 'Refresh the open editor without opening another panel.', annotations: readOnly,
    inputSchema: { known_version: z.number().int().nonnegative().optional() },
    _meta: { ui: { visibility: ['app'] } }
  }, async ({ known_version }) => {
    const state = await projectState();
    return known_version === state.summary.version ? { content: [] } : result(state);
  });
  server.registerTool('frame_edit_clip', {
    title: 'Trim or split a FRAME clip',
    description: 'Apply one trim or split to the live timeline. Use frame_inspect first and pass its current version.',
    inputSchema, annotations: write,
    _meta: { ui: { visibility: ['model'] } }
  }, async ({ expected_version, operation }) => {
    const applied = await frame('/api/call', {
      name: 'frame_edit',
      arguments: { project_id: projectId, expected_version, ops: [operation], agent: 'ChatGPT', fast: true }
    });
    if (applied.isError) {
      const message = applied.content[0].text.split('\n')[0];
      return { isError: true, content: text(message) };
    }
    const { summary } = await projectState();
    return { content: text('FRAME applied the edit.'), structuredContent: summary };
  });
  registerAppTool(server, 'frame_editor_edit', {
    description: 'Apply a trim or split requested by a person using the editor controls.',
    inputSchema, annotations: write, _meta: { ui: { visibility: ['app'] } }
  }, async ({ expected_version, operation }) => {
    const applied = await frame('/api/ui', {
      action: 'ops', project: projectId, expected_version, ops: [operation]
    });
    if (!applied.ok) return { isError: true, content: text(applied.error) };
    return result(await projectState());
  });
  return server;
}

const mediaPath = /^\/(media|thumbs|env|track|matte)\/(p_[a-z0-9]+)\/([a-zA-Z0-9_]+)$/;
const server = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, origin);
    if (pathname === '/mcp' && req.method === 'POST') {
      if (req.headers.origin && req.headers.origin !== origin) return res.writeHead(403).end();
      const mcp = createMcpServer();
      const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
      res.on('close', () => void mcp.close());
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
      return;
    }
    if (pathname === '/mcp') {
      return res.writeHead(405, { Allow: 'POST' }).end();
    }
    if (demo && req.method === 'GET' && (pathname === '/' || pathname === '/demo-host.js')) {
      const js = pathname.endsWith('.js');
      return res.writeHead(200, { 'Content-Type': js ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8' })
        .end(js ? demoScript : demoPage);
    }
    const match = mediaPath.exec(pathname);
    if (match?.[2] === projectId && req.method === 'GET') {
      const upstream = await fetch(BASE + pathname, {
        headers: req.headers.range ? { range: req.headers.range } : {},
        signal: AbortSignal.any([AbortSignal.timeout(30000), resSignal(res)])
      });
      const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' };
      for (const header of ['content-type', 'content-range', 'accept-ranges']) {
        if (upstream.headers.has(header)) headers[header] = upstream.headers.get(header);
      }
      res.writeHead(upstream.status, headers);
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
      else res.end();
      return;
    }
    res.writeHead(404).end();
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent && !res.destroyed) res.writeHead(502).end('FRAME is unavailable.');
    else res.destroy();
  }
});

function resSignal(res) {
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  return controller.signal;
}

server.listen(port, process.env.FRAME_CHATGPT_BIND || '127.0.0.1', () => {
  console.log(`FRAME ChatGPT adapter port ${port} · project ${projectId} · media origin ${origin}`);
});
