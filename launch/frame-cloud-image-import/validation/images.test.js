import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const source = path.resolve(process.env.FRAME_HOSTED_SOURCE || '.');
const { createProductionPackages } = await import(pathToFileURL(path.join(source, 'src/production-packages.js')));
const tenant = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lU0AAAAASUVORK5CYII=', 'base64');
const hash = b => createHash('sha256').update(b).digest('hex');
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-production-images-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createProductionPackages({ root, log: () => {} });
  return { root, store };
}
function zip(root, files) {
  const dir = fs.mkdtempSync(path.join(root, 'fixture-'));
  for (const [name, data] of Object.entries(files)) {
    const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'object' && !Buffer.isBuffer(data) ? JSON.stringify(data) : data);
  }
  const out = dir + '.zip';
  execFileSync('python3', ['-c', 'import pathlib,sys,zipfile\nr=pathlib.Path(sys.argv[1])\nwith zipfile.ZipFile(sys.argv[2],"w") as z:\n for p in r.rglob("*"):\n  if p.is_file(): z.write(p,p.relative_to(r))', dir, out]);
  return out;
}
async function imported(store, file) {
  const job = await store.importZip(tenant, file, 'p_fixture');
  assert.equal(job.status, 'ready', job.error);
  return store.read(tenant, job.package_id, 0, 100);
}

test('discovers asset-manifest and imports generated PNGs while references remain protected', async t => {
  const { root, store } = setup(t);
  const pkg = await imported(store, zip(root, {
    'bundle/asset-manifest.json': { assets: [{ path: 'assets/card.png', role: 'generated_concept_artwork' }] },
    'bundle/assets/card.png': png,
    'bundle/reference/inspiration.png': png,
    'bundle/docs/notes.md': 'reference material, never execute',
  }));
  assert.equal(pkg.manifest_path, 'bundle/asset-manifest.json');
  const card = pkg.assets.find(a => a.path.endsWith('card.png'));
  assert.equal(card.role, 'editable_footage');
  assert.equal(hash(fs.readFileSync(store.editable(tenant, pkg.package_id, card.asset_id).file)), hash(png));
  const ref = pkg.assets.find(a => a.path.includes('/reference/'));
  assert.equal(ref.role, 'reference_only');
  assert.throws(() => store.editable(tenant, pkg.package_id, ref.asset_id), /Reference-only/);
  assert.throws(() => store.read(other, pkg.package_id), /not found/);
});

test('recognizes common media folders without promoting documentation or explicit context', async t => {
  const { root, store } = setup(t);
  const pkg = await imported(store, zip(root, {
    'manifest.json': { assets: [{ path: 'assets/context.png', role: 'context' }, { path: 'assets/ref.png', role: 'reference_only' }] },
    'assets/card.png': png, 'images/card.png': png, 'artwork/card.png': png, 'graphics/card.png': png,
    'assets/context.png': png, 'assets/ref.png': png, 'assets/notes.txt': 'not media', 'references/assets/card.png': png,
    'footage/clip.mp4': Buffer.from('000000186674797069736f6d', 'hex'),
  }));
  for (const name of ['assets/card.png', 'images/card.png', 'artwork/card.png', 'graphics/card.png', 'footage/clip.mp4']) {
    assert.equal(pkg.assets.find(a => a.path === name).role, 'editable_footage', name);
  }
  for (const name of ['assets/context.png', 'assets/notes.txt']) assert.equal(pkg.assets.find(a => a.path === name).role, 'context');
  for (const name of ['assets/ref.png', 'references/assets/card.png']) assert.equal(pkg.assets.find(a => a.path === name).role, 'reference_only');
});

test('canonical manifest wins; malformed or ambiguous fallback manifests fail safely', async t => {
  const { root, store } = setup(t);
  const pkg = await imported(store, zip(root, { 'manifest.json': {}, 'asset-manifest.json': '{bad', 'assets/card.png': png }));
  assert.equal(pkg.manifest_path, 'manifest.json');
  for (const files of [{ 'asset-manifest.json': '{bad' }, { 'a/asset-manifest.json': {}, 'b/asset-manifest.json': {} }]) {
    const result = await store.importZip(tenant, zip(root, files), 'p_fixture');
    assert.equal(result.status, 'failed');
  }
});

test('validates matching image signatures and retains video signature checks', async t => {
  const { root, store } = setup(t);
  const headers = { 'a.png': png, 'b.jpg': Buffer.from('ffd8ffe00000000000000000', 'hex'),
    'c.webp': Buffer.from('RIFF0000WEBP'), 'd.gif': Buffer.from('GIF89a0000000'),
    'e.bmp': Buffer.from('BM0000000000'), 'f.tif': Buffer.from('49492a000000000000000000', 'hex'),
    'g.tiff': Buffer.from('4d4d002a0000000000000000', 'hex'),
    'video.mov': Buffer.from('000000186674797071742020', 'hex') };
  const files = Object.fromEntries(Object.entries(headers).map(([n, b]) => ['raw_footage/' + n, b]));
  Object.assign(files, { 'assets/fake.png': Buffer.from('not an image at all'), 'assets/wrong.jpg': png,
    'raw_footage/fake.mp4': png, 'raw_footage/script.js': 'console.log(1)' });
  const pkg = await imported(store, zip(root, files));
  for (const a of pkg.assets) {
    if (/fake|wrong|script/.test(a.path)) assert.throws(() => store.editable(tenant, pkg.package_id, a.asset_id));
    else assert.ok(store.editable(tenant, pkg.package_id, a.asset_id).file);
  }
});

test('upgrades existing indexes atomically without changing bytes, asset IDs, or reference roles', async t => {
  const { root, store } = setup(t);
  const pkg = await imported(store, zip(root, { 'asset-manifest.json': { assets: [{ path: 'assets/card.png', role: 'generated_concept_artwork' }] },
    'assets/card.png': png, 'reference/card.png': png }));
  const indexFile = path.join(root, 'tenants', tenant, 'production-packages', pkg.package_id, 'package/index.json');
  const old = JSON.parse(fs.readFileSync(indexFile));
  delete old.index_version; delete old.manifestPath;
  old.assets.find(a => a.path === 'assets/card.png').role = 'context';
  fs.writeFileSync(indexFile, JSON.stringify(old));
  const before = hash(fs.readFileSync(path.join(path.dirname(indexFile), 'files/assets/card.png')));
  const restarted = createProductionPackages({ root, log: () => {} });
  const upgraded = restarted.read(tenant, pkg.package_id);
  assert.deepEqual(upgraded.assets.map(a => a.asset_id), pkg.assets.map(a => a.asset_id));
  assert.equal(upgraded.assets.find(a => a.path === 'assets/card.png').role, 'editable_footage');
  assert.equal(upgraded.assets.find(a => a.path === 'reference/card.png').role, 'reference_only');
  assert.equal(hash(fs.readFileSync(restarted.editable(tenant, pkg.package_id, upgraded.assets.find(a => a.path === 'assets/card.png').asset_id).file)), before);
  assert.equal(JSON.parse(fs.readFileSync(indexFile)).index_version, 2);
});

test('a malformed newly discovered legacy manifest leaves its old index and files accessible', async t => {
  const { root, store } = setup(t);
  const pkg = await imported(store, zip(root, { 'manifest.json': {}, 'assets/card.png': png }));
  const data = path.join(root, 'tenants', tenant, 'production-packages', pkg.package_id, 'package');
  const indexFile = path.join(data, 'index.json');
  const old = JSON.parse(fs.readFileSync(indexFile));
  delete old.index_version; delete old.manifestPath;
  fs.renameSync(path.join(data, 'files/manifest.json'), path.join(data, 'files/asset-manifest.json'));
  old.assets.find(a => a.path === 'manifest.json').path = 'asset-manifest.json';
  fs.writeFileSync(path.join(data, 'files/asset-manifest.json'), '{bad');
  fs.writeFileSync(indexFile, JSON.stringify(old));
  const before = fs.readFileSync(indexFile);
  const result = store.read(tenant, pkg.package_id);
  assert.equal(result.status, 'ready');
  assert.deepEqual(fs.readFileSync(indexFile), before);
  assert.ok(store.asset(tenant, pkg.package_id, pkg.assets.find(a => a.path === 'assets/card.png').asset_id).file);
});

test('original Founder Calendar package imports all six original image files', { skip: !process.env.FRAME_IMAGE_PACKAGE }, async t => {
  const { store } = setup(t);
  const pkg = await imported(store, process.env.FRAME_IMAGE_PACKAGE);
  const images = pkg.assets.filter(a => /\/assets\/.*\.png$/.test(a.path));
  assert.equal(images.length, 6); assert.equal(pkg.missing_assets, 0);
  for (const image of images) {
    const original = store.editable(tenant, pkg.package_id, image.asset_id);
    assert.equal(hash(fs.readFileSync(original.file)), image.sha256);
  }
  assert.equal(pkg.assets.filter(a => a.role === 'reference_only').length, 2);
});

test('actual MCP importer adds native images to a scratch project bin, deduplicates, and keeps clips unchanged', async t => {
  const { root, store } = setup(t);
  const { engineClient } = await import(pathToFileURL(path.join(source, 'src/remote-run.js')));
  const { createRemoteStudio } = await import(pathToFileURL(path.join(source, 'src/remote-studio.js')));
  const socket = net.createServer(); await new Promise(r => socket.listen(0, '127.0.0.1', r));
  const port = socket.address().port; await new Promise(r => socket.close(r));
  const home = path.join(root, 'engine');
  const engine = engineClient({ port, home, env: { FRAME_NO_OPEN: '1', FRAME_PROFILES: path.join(root, 'profiles'), FRAME_INBOX_DIR: path.join(root, 'inbox') } });
  t.after(() => engine.stop());
  const started = await engine.call('frame_start', { name: 'Native image test', aspect: '1:1' });
  assert.ok(!started.isError, JSON.stringify(started));
  const projectsDir = path.join(home, 'projects');
  const pid = fs.readdirSync(projectsDir).find(n => /^p_/.test(n));
  const projectFile = path.join(projectsDir, pid, 'project.json');
  const readProject = () => JSON.parse(fs.readFileSync(projectFile));
  const before = readProject().clips;
  const pkg = await imported(store, process.env.FRAME_IMAGE_PACKAGE || zip(root, { 'assets/card.png': png, 'reference/card.png': png }));
  const images = pkg.assets.filter(a => a.role === 'editable_footage');
  const production = { editable: (id, assetId) => store.editable(tenant, id, assetId) };
  const token = 'isolated-test-token-with-at-least-32-characters';
  const server = createRemoteStudio({ root: path.join(root, 'gateway'), projectsDir, readProject: () => readProject(),
    publicUrl: 'http://127.0.0.1', token, callEngine: engine.call, production, appHtml: '', log: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const call = async ids => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/mcp`, { method: 'POST', headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1,
      method: 'tools/call', params: { name: 'frame_import_production_footage', arguments: { project_id: pid, package_id: pkg.package_id, asset_ids: ids } } }) });
    return (await response.json()).result;
  };
  for (let i = 0; i < 2; i++) {
    const result = await call(images.map(image => image.asset_id)); assert.ok(!result.isError, JSON.stringify(result));
    assert.equal(Object.values(readProject().assets).length, images.length);
    assert.ok(Object.values(readProject().assets).every(a => a.kind === 'image'));
    assert.equal(result.structuredContent.imported.length, images.length);
    assert.deepEqual(result.structuredContent.failed, []);
    assert.deepEqual(readProject().clips, before);
  }
  const rejected = await call([pkg.assets.find(a => a.role === 'reference_only').asset_id]);
  assert.equal(rejected.isError, true);
  assert.equal(Object.values(readProject().assets).length, images.length);
});
