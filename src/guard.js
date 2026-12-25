// Request and path guards. Local FRAME keeps its localhost Host/Origin check.
// A published app verifies the signed-in viewer and keeps file access inside FRAME_HOME.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './util.js';

export const published = () => !!(process.env.CURSOR_APP_ID || process.env.VERCEL);

const ID = /^[A-Za-z0-9_-]{1,80}$/;
export const safeId = (id) => typeof id === 'string' && ID.test(id);

export function assertSafeId(id, label = 'id') {
  if (!safeId(id)) throw new Error(`Invalid ${label}.`);
  return id;
}

function real(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

export function insideHome(file) {
  const root = real(HOME);
  const target = real(file);
  return target === root || target.startsWith(root + path.sep);
}

/** Published imports may only read files already stored under FRAME_HOME. Local FRAME still imports any readable path. */
export function assertImportPath(file) {
  const abs = path.resolve(String(file).replace(/^~(?=[\\/])/, process.env.HOME || ''));
  if (!published()) return abs;
  if (!insideHome(abs)) throw new Error('Published Frame can only import files stored in its own data folder.');
  return abs;
}

export function assertOutputDir(dir) {
  if (!dir) return dir;
  const abs = path.resolve(String(dir).replace(/^~(?=[\\/])/, process.env.HOME || ''));
  if (published() && !insideHome(abs)) throw new Error('Published Frame can only write renders inside its own data folder.');
  return abs;
}

export function localHostAllowed(req, port) {
  const allowed = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!allowed.has(req.headers.host)) return false;
  if (req.headers.origin && !allowed.has(String(req.headers.origin).replace(/^https?:\/\//, ''))) return false;
  return true;
}

export async function publishedViewer(req) {
  const { getIdentity } = await import('../cursor/identity.js');
  return getIdentity(req);
}

const EXPENSIVE = new Set(['frame_render', 'frame_import', 'frame_view', 'frame_demo', 'frame_crew', 'frame_decide', 'frame_cutout', 'frame_camera_move', 'frame_transcribe']);
const hits = [];
/** Published host: cap expensive tool calls so one viewer cannot pin the machine. Local Frame is unchanged. */
export function allowCall(name) {
  if (!published() || !EXPENSIVE.has(name)) return true;
  const now = Date.now();
  while (hits.length && now - hits[0] > 60_000) hits.shift();
  if (hits.length >= 30) return false;
  hits.push(now);
  return true;
}
