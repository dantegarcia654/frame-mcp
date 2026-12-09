import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { driveSource } from './production-drive.js';

const GiB = 1024 ** 3;
const MAX_BYTES = 10 * GiB;
const MAX_FILES = 2000;
const EDITABLE = /\.(mp4|mov|m4v)$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i;
const INDEX_VERSION = 2;
const TEXT_BYTES = 256 * 1024;
const ID = /^[a-f0-9]{24}$/;
const media = /\.(mp4|mov|m4v|mkv|webm|avi|mts|mxf|mp3|wav|m4a|aac|flac|ogg|aif|aiff|opus|png|jpe?g|gif|webp|bmp|tiff?)$/i;
const textFile = /\.(json|md|txt|csv|srt|vtt)$/i;
const sha = (str) => createHash('sha256').update(str).digest('hex').slice(0, 24);
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
};

function segment(name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || Buffer.byteLength(name) > 255 || /[\/\\:\x00-\x1f\x7f]/.test(name)) {
    throw new Error('The package contains an unsupported file or folder name.');
  }
  return name;
}
function relative(name) {
  if (typeof name !== 'string' || name.length > 2048) throw new Error('Invalid package path.');
  return name.split('/').map(segment).join('/');
}
function budget(root) {
  const disk = fs.statfsSync(root);
  let remaining = Math.min(MAX_BYTES, Math.max(0, disk.bavail * disk.bsize - GiB));
  let count = 0;
  const used = new Set();
  return (name, bytes) => {
    relative(name);
    if (++count > MAX_FILES) throw new Error('The package has too many files and folders (limit 2,000).');
    if (used.has(name)) throw new Error('The package has duplicate paths.');
    used.add(name);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > remaining) throw new Error('The package exceeds the size limit or available storage.');
    remaining -= bytes;
  };
}
async function copy(source, dest, expected, checksums = {}) {
  await fsp.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
  let size = 0;
  const hash = createHash('sha256');
  const md5 = checksums.md5Checksum && createHash('md5');
  await pipeline(source, new Transform({
    transform(chunk, _, cb) {
      size += chunk.length;
      if (size > expected) return cb(new Error('Package source returned more bytes than expected.'));
      hash.update(chunk);
      md5?.update(chunk);
      cb(null, chunk);
    },
  }), fs.createWriteStream(dest, { flags: 'wx', mode: 0o600 }));
  const digest = hash.digest('hex');
  if (size !== expected || (checksums.sha256Checksum && digest !== checksums.sha256Checksum) ||
      (md5 && md5.digest('hex') !== checksums.md5Checksum)) throw new Error('A package item changed or failed its checksum during transfer.');
  return digest;
}

const openZip = (file) => new Promise((resolve, reject) => yauzl.open(file, {
  lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true,
}, (err, zip) => err ? reject(err) : resolve(zip)));
async function extract(file, dest) {
  const zip = await openZip(file);
  const reserve = budget(dest), entries = [];
  try {
    await new Promise((resolve, reject) => {
      zip.on('error', reject);
      zip.once('end', resolve);
      zip.on('entry', (entry) => {
        Promise.resolve().then(async () => {
          const folder = entry.fileName.endsWith('/');
          const name = relative(folder ? entry.fileName.slice(0, -1) : entry.fileName);
          const type = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (type && type !== (folder ? 0o040000 : 0o100000)) throw new Error('Only regular files and folders can be imported from ZIP.');
          reserve(name, entry.uncompressedSize);
          const destFile = path.join(dest, name);
          if (folder) { await fsp.mkdir(destFile, { recursive: true, mode: 0o700 }); entries.push({ path: name, directory: true }); }
          else {
            const stream = await new Promise((res, rej) => zip.openReadStream(entry, (err, stream) => err ? rej(err) : res(stream)));
            const sha256 = await copy(stream, destFile, entry.uncompressedSize);
            entries.push({ path: name, bytes: entry.uncompressedSize, sha256 });
          }
        }).then(() => zip.readEntry(), reject);
      });
      zip.readEntry();
    });
  } finally { zip.close(); }
  return entries;
}

function driveFileSize(file) {
  if (file.mimeType?.startsWith('application/vnd.google-apps.') || file.capabilities?.canDownload === false) {
    throw new Error('A Drive item cannot be downloaded as an original. Check access and use stored files in the package.');
  }
  return Number(file.size ?? NaN);
}

async function fromDrive(drive, dest, archive, role) {
  const { root } = drive;
  if (role && (drive.isFolder(root) || /\.zip$/i.test(root.name) || root.mimeType === 'application/zip')) {
    throw new Error('Use the manifest or folder names to classify files inside a package.');
  }
  if (!drive.isFolder(root)) {
    const size = driveFileSize(root);
    budget(dest)(segment(root.name), size);
    if (/\.zip$/i.test(root.name) || root.mimeType === 'application/zip') {
      await copy(await drive.download(root), archive, size, root);
      return { entries: await extract(archive, dest), archive: root.name };
    }
    const sha256 = await copy(await drive.download(root), path.join(dest, root.name), size, root);
    return { entries: [{ path: root.name, bytes: size, sha256, explicitRole: role }] };
  }
  const reserve = budget(dest), entries = [];
  async function visit(folder, name, depth) {
    if (depth > 32) throw new Error('The Google Drive folder is nested too deeply.');
    reserve(name, 0);
    await fsp.mkdir(path.join(dest, name), { recursive: true, mode: 0o700 });
    entries.push({ path: name, directory: true });
    for await (const child of drive.children(folder)) {
      const childPath = name + '/' + segment(child.name);
      if (drive.isFolder(child)) await visit(child, childPath, depth + 1);
      else {
        const size = driveFileSize(child);
        reserve(childPath, size);
        const sha256 = await copy(await drive.download(child), path.join(dest, childPath), size, child);
        entries.push({ path: childPath, bytes: size, mime: child.mimeType, sha256 });
      }
    }
  }
  await visit(root, segment(root.name), 0);
  return { entries };
}

function classify(name, explicit) {
  if (explicit) {
    if (['editable', 'editable_footage', 'raw_footage', 'footage'].includes(explicit)) return 'editable_footage';
    if (['reference', 'reference_only', 'reference_media'].includes(explicit)) return 'reference_only';
    if (['artwork', 'image', 'editable_image', 'generated_concept_artwork'].includes(explicit) && IMAGE.test(name)) return 'editable_footage';
    return 'context';
  }
  if (/(?:^|\/)(?:\d+_)?references?(?:\/|$)/i.test(name)) return 'reference_only';
  if (/(?:^|\/)(?:\d+_)?(?:assets|images|artwork|graphics)(?:\/|$)/i.test(name) && IMAGE.test(name)) return 'editable_footage';
  return /(?:^|\/)(?:\d+_)?(?:raw_footage|editable_footage|footage)(?:\/|$)/i.test(name) && media.test(name) ? 'editable_footage' : 'context';
}

function indexPackage(tree, entries) {
  const canonical = entries.filter((e) => !e.directory && /(?:^|\/)manifest\.json$/i.test(e.path));
  const candidates = canonical.length ? canonical : entries.filter((e) => !e.directory && /(?:^|\/)asset-manifest\.json$/i.test(e.path));
  const shallow = Math.min(...candidates.map((e) => e.path.split('/').length));
  const manifests = candidates.filter((e) => e.path.split('/').length === shallow);
  if (manifests.length > 1) throw new Error('Multiple package manifests were found at the same level.');
  const manifestPath = manifests[0]?.path;
  let manifest = null;
  const declarations = new Map(), references = Object.create(null);
  const prefix = manifestPath && path.posix.dirname(manifestPath);
  if (manifestPath) {
    if (manifests[0].bytes > TEXT_BYTES) throw new Error('The package manifest exceeds 256 KiB.');
    try { manifest = read(path.join(tree, manifestPath)); } catch { throw new Error('The package manifest contains invalid JSON.'); }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('The package manifest must contain a JSON object.');
    const dir = prefix;
    for (const declaration of Array.isArray(manifest.assets) ? manifest.assets : []) {
      if (typeof declaration?.path !== 'string') continue;
      const name = relative(declaration.path);
      const full = dir === '.' ? name : dir + '/' + name;
      if (declarations.has(full)) throw new Error('The manifest declares the same asset path twice.');
      declarations.set(full, declaration);
    }
  }
  const assets = entries.filter((entry) => !entry.directory).map(({ explicitRole, ...entry }) => ({
    ...entry, asset_id: sha(entry.path), role: classify(entry.path, declarations.get(entry.path)?.role || explicitRole), present: true,
  }));
  const available = new Set(assets.map((a) => a.path));
  for (const [name, d] of declarations) {
    if (!available.has(name)) assets.push({ path: name, asset_id: sha(name), role: classify(name, d.role), present: false });
  }
  for (const shot of Array.isArray(manifest?.shots) ? manifest.shots : []) {
    if (typeof shot?.id !== 'string' || !Array.isArray(shot.references)) continue;
    const paths = new Set(shot.references.map((item) => typeof item === 'string' ? item : item?.path));
    const ids = assets.filter((asset) => asset.role === 'reference_only' &&
      paths.has(prefix === '.' ? asset.path : (asset.path.startsWith(prefix + '/') && asset.path.slice(prefix.length + 1)))).map((asset) => asset.asset_id);
    if (ids.length) references[shot.id] = ids;
  }
  for (const asset of assets) {
    if (asset.role !== 'reference_only') continue;
    for (const id of Array.isArray(declarations.get(asset.path)?.shot_ids) ? declarations.get(asset.path).shot_ids : []) {
      if (typeof id !== 'string') continue;
      const ids = references[id] ||= [];
      if (!ids.includes(asset.asset_id)) ids.push(asset.asset_id);
    }
  }
  const directories = new Set();
  for (const entry of entries) {
    let folder = entry.directory ? entry.path : path.posix.dirname(entry.path);
    while (folder !== '.') {
      directories.add(folder);
      folder = path.posix.dirname(folder);
    }
  }
  return { index_version: INDEX_VERSION, manifestPath, references, project: typeof manifest?.project === 'string' ? manifest.project.slice(0, 200) : undefined,
    directories: [...directories].sort(), assets };
}

export function createProductionPackages({ root, openDrive, log = console.log }) {
  const packages = (tenant) => {
    if (!/^[a-f0-9-]{36}$/.test(tenant)) throw new Error('Invalid FRAME account.');
    return path.join(root, 'tenants', tenant, 'production-packages');
  };
  const active = new Map();
  const get = (tenant, id) => {
    if (!ID.test(id || '')) throw new Error('Invalid production package ID.');
    const dir = path.join(packages(tenant), id), file = path.join(dir, 'job.json');
    if (!fs.existsSync(file)) throw new Error('Production package not found.');
    const job = read(file);
    if (job.status === 'importing' && !active.has(id)) {
      // The original bytes and index are visible only after the final rename.
      if (fs.existsSync(path.join(dir, 'package', 'index.json'))) {
        job.status = 'ready';
      } else {
        job.status = 'interrupted';
        job.error = 'Import interrupted. Start a new import from the same source.';
        fs.rmSync(path.join(dir, 'work'), { recursive: true, force: true });
      }
      write(file, job);
    }
    return { job, dir };
  };
  function start(tenant, details, load, background) {
    if (active.size) throw new Error('A production package import is already running. Try again when it finishes.');
    const base = packages(tenant);
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    for (const prior of fs.readdirSync(base).filter((name) => ID.test(name))) get(tenant, prior);
    const id = randomBytes(12).toString('hex'), dir = path.join(base, id);
    const work = path.join(dir, 'work'), tree = path.join(work, 'files');
    const job = { package_id: id, status: 'importing', created_at: new Date().toISOString(), ...details };
    fs.mkdirSync(tree, { recursive: true, mode: 0o700 });
    write(path.join(dir, 'job.json'), job);
    const pending = Promise.resolve().then(async () => {
      try {
        const result = await load(tree, path.join(work, 'source.zip'));
        const index = indexPackage(tree, result.entries);
        if (result.archive) {
          const file = path.join(work, 'source.zip');
          index.archive = { name: result.archive, asset_id: sha('archive\0' + result.archive), bytes: fs.statSync(file).size };
        }
        write(path.join(work, 'index.json'), index);
        fs.renameSync(work, path.join(dir, 'package'));
        job.status = 'ready';
      } catch (error) {
        job.status = 'failed';
        // Provider and I/O errors can contain private file paths or credential-related request details.
        job.error = error.code || error.name !== 'Error' ? 'FRAME could not read or store this package.' : error.message;
        fs.rmSync(work, { recursive: true, force: true });
        log('FRAME production package import failed');
      } finally {
        write(path.join(dir, 'job.json'), job);
      }
      return job;
    }).finally(() => active.delete(id));
    active.set(id, pending);
    if (background) pending.catch(() => log('FRAME could not save the production import status'));
    return background ? job : pending;
  }
  function ready(tenant, id) {
    const { job, dir } = get(tenant, id);
    if (job.status !== 'ready') throw new Error(`Production package is ${job.status}.`);
    const dataDir = path.join(dir, 'package');
    const file = path.join(dataDir, 'index.json');
    let index = read(file);
    if ((index.index_version || 1) < INDEX_VERSION) {
      // Upgrade only derived metadata. Keep file bytes, IDs, reference roles,
      // archive, project and timeline intact, including across restarts.
      const entries = index.assets.filter((asset) => asset.present).map((asset) => ({
        path: asset.path, bytes: asset.bytes, sha256: asset.sha256,
        explicitRole: ['editable_footage', 'reference_only'].includes(asset.role) ? asset.role : undefined,
      }));
      try {
        const next = { ...indexPackage(path.join(dataDir, 'files'), entries), archive: index.archive };
        write(file, next);
        index = next;
      } catch {
        // A newly discovered malformed fallback manifest must not hide an
        // otherwise readable old package. Keep the original index recoverable.
        log('FRAME could not upgrade production package metadata');
      }
    }
    return { job, dataDir, index };
  }
  return {
    importDrive(tenant, input, projectId, role) {
      if (!openDrive) throw new Error('Google Drive imports are not configured on this FRAME host.');
      const source = driveSource(input);
      return start(tenant, { source: 'google_drive', project_id: projectId }, async (tree, archive) =>
        fromDrive(await openDrive(tenant, source), tree, archive, role), true);
    },
    importZip(tenant, file, projectId, { source = 'operator_zip' } = {}) {
      return start(tenant, { source, project_id: projectId }, async (tree, archive) => {
        const name = segment(path.basename(file)), size = fs.statSync(file).size;
        budget(tree)(name, size);
        await copy(fs.createReadStream(file), archive, size);
        return { entries: await extract(archive, tree), archive: name };
      }, false);
    },
    list(tenant) {
      const base = packages(tenant);
      if (!fs.existsSync(base)) return [];
      return fs.readdirSync(base).filter((id) => ID.test(id)).map((id) => get(tenant, id).job)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    read(tenant, id, offset = 0, limit = 50) {
      const { job, dir } = get(tenant, id);
      if (job.status !== 'ready') return job;
      const { dataDir, index } = ready(tenant, id);
      const manifest = index.manifestPath ? fs.readFileSync(path.join(dataDir, 'files', index.manifestPath), 'utf8') : null;
      return { ...job, project: index.project, manifest, manifest_path: index.manifestPath,
        manifest_asset_id: index.manifestPath ? sha(index.manifestPath) : undefined,
        total_assets: index.assets.length, missing_assets: index.assets.filter((a) => !a.present).length,
        directories: index.directories, reference_asset_ids_by_shot: index.references, archive: index.archive, assets: index.assets.slice(offset, offset + limit) };
    },
    asset(tenant, id, assetId) {
      if (!ID.test(assetId || '')) throw new Error('Invalid production asset ID.');
      const { index, dataDir } = ready(tenant, id);
      const asset = index.assets.find((a) => a.asset_id === assetId);
      if (!asset && index.archive?.asset_id === assetId) {
        return { asset: { ...index.archive, path: index.archive.name, present: true, mime: 'application/zip', role: 'context' }, file: path.join(dataDir, 'source.zip') };
      }
      if (!asset) throw new Error('Production asset not found.');
      if (!asset.present) throw new Error('The manifest lists this asset, but its file is missing from the package.');
      return { asset, file: path.join(dataDir, 'files', asset.path), text: textFile.test(asset.path) && asset.bytes <= TEXT_BYTES };
    },
    editable(tenant, id, assetId) {
      const item = this.asset(tenant, id, assetId);
      if (item.asset.role !== 'editable_footage') throw new Error('Only editable production media can be added to the project. Reference-only and context files cannot be imported.');
      const image = IMAGE.test(item.asset.path);
      if (!EDITABLE.test(item.asset.path) && !image) throw new Error('Production media must be an MP4, M4V, MOV, PNG, JPEG, WebP, GIF, BMP, or TIFF file.');
      const fd = fs.openSync(item.file, 'r');
      try {
        const header = Buffer.alloc(12);
        const size = fs.readSync(fd, header, 0, header.length, 0);
        let valid = size === 12 && header.toString('ascii', 4, 8) === 'ftyp';
        if (image) {
          const ext = path.extname(item.asset.path).toLowerCase();
          valid = ext === '.png' ? size >= 8 && header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
            : ['.jpg', '.jpeg'].includes(ext) ? size >= 3 && header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
            : ext === '.webp' ? size === 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP'
            : ext === '.gif' ? size >= 6 && ['GIF87a', 'GIF89a'].includes(header.toString('ascii', 0, 6))
            : ext === '.bmp' ? size >= 2 && header.toString('ascii', 0, 2) === 'BM'
            : size >= 4 && ['49492a00', '4d4d002a'].includes(header.subarray(0, 4).toString('hex'));
        }
        if (!valid) throw new Error(image ? 'Production image header does not match its file type.' : 'Production footage must contain a valid MP4 or MOV file header.');
      } finally { fs.closeSync(fd); }
      return item;
    },
    async stop() { await Promise.allSettled(active.values()); },
  };
}
