// Agent skills served over MCP (extension io.modelcontextprotocol/skills, as used by FastMCP Skill Drop).
// Each skill folder has SKILL.md at its root; every file is a resource skill://<name>/<path> with a
// sha256 digest and byte size. Hosts that cannot load skills natively read them through frame_read_skill.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills';
const MAX_FILES = 512, MAX_BYTES = 16 * 1024 * 1024, NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TYPES = { '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json', '.yaml': 'application/yaml', '.yml': 'application/yaml',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.py': 'text/x-python', '.sh': 'text/x-shellscript', '.html': 'text/html', '.css': 'text/css',
  '.csv': 'text/csv', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.mov': 'video/quicktime' };
const isText = (mime) => /^text\/|json|yaml|javascript|svg/.test(mime);

// A small YAML subset for SKILL.md frontmatter: scalars (plain or quoted) and one level of nested maps.
export function parseFrontmatter(src) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  if (!m) throw new Error('SKILL.md must start with --- frontmatter ---');
  const out = {}; let parent = null;
  const scalar = (v) => {
    v = v.trim();
    if (/^"(.*)"$/.test(v)) return JSON.parse(v);
    if (/^'(.*)'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
    if (/^[[{|>&*!%@`]/.test(v)) throw new Error(`Unsupported YAML value (quote it): ${v.slice(0, 40)}`);
    if (v === 'true' || v === 'false') return v === 'true';
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  };
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const kv = /^(\s*)([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(line);
    if (!kv) throw new Error(`Invalid frontmatter line: ${line.slice(0, 60)}`);
    const [, indent, key, value] = kv;
    if (!indent) { if (value === undefined || value === '') { out[key] = {}; parent = key; } else { out[key] = scalar(value); parent = null; } }
    else { if (!parent) throw new Error(`Unexpected indentation: ${line.slice(0, 60)}`); out[parent][key] = scalar(value ?? ''); }
  }
  return { frontmatter: out, body: src.slice(m[0].length) };
}

function loadSkill(dir) {
  const name = path.basename(dir), raw = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  const { frontmatter } = parseFrontmatter(raw);
  if (frontmatter.name !== name || !NAME.test(name) || name.length > 64) throw new Error(`Skill "${name}": frontmatter name must equal the folder name (lowercase letters, digits, hyphens)`);
  if (typeof frontmatter.description !== 'string' || !frontmatter.description || frontmatter.description.length > 1024) throw new Error(`Skill "${name}": description must be 1–1024 characters`);
  const files = [];
  let total = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;                       // never follow links out of the skill folder
      if (e.isDirectory()) { walk(full); continue; }
      if (!e.isFile()) continue;
      const bytes = fs.readFileSync(full), rel = path.relative(dir, full).split(path.sep).join('/');
      total += bytes.length;
      if (files.length >= MAX_FILES || total > MAX_BYTES) throw new Error(`Skill "${name}" exceeds ${MAX_FILES} files or 16 MiB`);
      const mimeType = TYPES[path.extname(e.name).toLowerCase()] || 'application/octet-stream';
      files.push({ uri: `skill://${name}/${rel}`, path: rel, abs: full, mimeType, size: bytes.length, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), bytes });
    }
  };
  walk(dir);
  return { name, uri: `skill://${name}/SKILL.md`, frontmatter, files };
}

export function createSkills({ dirs = [], log = () => {} }) {
  let skills = new Map(), loadedAt = 0;
  function reload() {
    const next = new Map();
    for (const root of dirs) {
      if (!root || !fs.existsSync(root)) continue;
      const candidates = fs.existsSync(path.join(root, 'SKILL.md')) ? [root] : fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(root, e.name));
      for (const d of candidates) {
        if (!fs.existsSync(path.join(d, 'SKILL.md'))) continue;
        try { const s = loadSkill(d); next.set(s.name, s); } catch (e) { log(`skill skipped: ${e.message}`); }
      }
    }
    skills = next; loadedAt = Date.now();
  }
  const fresh = () => { if (Date.now() - loadedAt > 5000) reload(); return skills; };
  const entry = (s) => ({ uri: s.uri, frontmatter: s.frontmatter, resources: s.files.map(({ uri, digest, size }) => ({ uri, digest, size })) });
  const version = (s) => s.frontmatter.metadata?.version;
  const isPlanning = (s) => {
    if (!/^[1-9]\d*$/.test(String(version(s)))) return false;
    // The original private package predates the studio opt-in.
    return s.frontmatter.metadata?.['frame-mode'] === 'planning'
      || (s.name === 'caption-story' && String(version(s)) === '1');
  };
  const findFile = (uri) => { const m = /^skill:\/\/([^/]+)\/(.+)$/.exec(String(uri || '')); const s = m && fresh().get(m[1]); return s && s.files.find((f) => f.path === m[2]); };
  return {
    reload,
    list: () => ({ resultType: 'complete', skills: [...fresh().values()].map(entry), ttlMs: 5000, cacheScope: 'private' }),
    get: (uri) => { const s = [...fresh().values()].find((x) => x.uri === uri); if (!s) throw Object.assign(new Error('Unknown skill'), { rpcCode: -32602 }); return { resultType: 'complete', skill: entry(s), ttlMs: 5000, cacheScope: 'private' }; },
    resources: () => [...fresh().values()].flatMap((s) => s.files.map((f) => ({ uri: f.uri, name: `${s.name}/${f.path}`, mimeType: f.mimeType, size: f.size }))),
    read: (uri) => { const f = findFile(uri); if (!f) return null; return isText(f.mimeType) ? { uri: f.uri, mimeType: f.mimeType, text: f.bytes.toString('utf8') } : { uri: f.uri, mimeType: f.mimeType, blob: f.bytes.toString('base64') }; },
    summary: () => [...fresh().values()].map((s) => ({
      name: s.name, description: s.frontmatter.description, version: version(s), files: s.files.map((f) => f.path),
      ...(isPlanning(s) ? { mode: 'planning', digest: s.files.find((f) => f.path === 'SKILL.md').digest } : {}),
    })),
    // Media bundled with a skill (music, stills, sample clips) can be imported into an edit; nothing outside skill folders.
    mediaFile: (name, file) => { const s = fresh().get(name); if (!s) throw new Error(`No skill named "${name}"`); const f = s.files.find((x) => x.path === file); if (!f) throw new Error(`Skill "${name}" has no file "${file}"`); if (!/^(audio|video|image)\//.test(f.mimeType) || f.mimeType === 'image/svg+xml') throw new Error(`"${file}" is not audio, video or an image`); return f.abs; },
    readByName: (name, file = 'SKILL.md', expectedDigest) => {
      const s = fresh().get(name);
      if (!s) throw new Error(`No skill named "${name}". frame_list_skills names the available skills.`);
      const f = s.files.find((x) => x.path === file);
      if (!f) throw new Error(`Skill "${name}" has no file "${file}"`);
      if (expectedDigest !== undefined && f.digest !== expectedDigest) throw new Error('The installed skill changed. Select the current version in FRAME and request a new draft.');
      if (!isText(f.mimeType)) throw new Error(`"${file}" is not a text file`);
      return { skill: name, file, uri: f.uri, version: version(s), digest: f.digest, text: f.bytes.toString('utf8') };
    },
  };
}
