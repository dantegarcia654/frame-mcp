// Segment-level render cache: unchanged timeline windows reuse their last draft encode.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildGraph, ffmpegArgs, runFfmpeg } from './render.js';
import { projectDuration, end } from './project.js';
import { mkdirp, round } from './util.js';

const hashOf = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 20);

export function cutPoints(p) {
  const D = projectDuration(p);
  const pts = new Set([0, round(D, 3)]);
  for (const c of p.clips) {
    pts.add(round(c.start, 3));
    pts.add(round(end(c), 3));
  }
  return [...pts].filter((t) => t >= 0 && t <= D + 1e-6).sort((a, b) => a - b);
}

function clipFingerprint(p, c) {
  const asset = c.asset ? p.assets[c.asset] : null;
  return {
    id: c.id, kind: c.kind, asset: c.asset, path: asset?.path, track: c.track,
    start: c.start, in: c.in, out: c.out, speed: c.speed, volume: c.volume, muted: c.muted,
    fit: c.fit, scale: c.scale, x: c.x, y: c.y, opacity: c.opacity, fadeIn: c.fadeIn, fadeOut: c.fadeOut,
    grade: c.grade, key: c.key, text: c.text, effect: c.effect, source: c.source, move: c.move,
    raster: c.kind === 'text' ? p.rasters?.[c.id]?.hash : undefined,
  };
}

export function segmentKey(p, t0, t1, quality) {
  const clips = p.clips.filter((c) => end(c) > t0 + 0.0005 && c.start < t1 - 0.0005).map((c) => clipFingerprint(p, c));
  return hashOf({ w: p.width, h: p.height, fps: p.fps, quality, t0, t1, clips, loudnorm: false });
}

export function planSegments(p, quality = 'draft') {
  const pts = cutPoints(p);
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const t0 = pts[i], t1 = pts[i + 1];
    if (t1 - t0 < 0.02) continue;
    segs.push({ t0, t1, key: segmentKey(p, t0, t1, quality), duration: round(t1 - t0, 3) });
  }
  return segs;
}

export async function renderCached(p, {
  cacheDir, outFile, quality = 'draft', rasters, effects, assetPath, loudnorm = false, onProgress,
} = {}) {
  mkdirp(cacheDir);
  const segs = planSegments(p, quality);
  if (!segs.length) throw new Error('Nothing to render.');
  const t0 = Date.now();
  let hits = 0, misses = 0;
  const files = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const file = path.join(cacheDir, `seg_${seg.key}.mp4`);
    if (fs.existsSync(file) && fs.statSync(file).size > 500) {
      hits++;
    } else {
      misses++;
      const g = buildGraph(p, {
        window: [seg.t0, seg.t1], rasters, effects, assetPath,
        scale: quality === 'draft' ? 0.5 : 1, loudnorm: false,
      });
      await runFfmpeg(ffmpegArgs(g, file, { quality }), seg.duration);
    }
    files.push(file);
    onProgress?.((i + 1) / segs.length, { hits, misses, segment: seg });
  }
  const list = path.join(cacheDir, `concat_${hashOf(files)}.txt`);
  fs.writeFileSync(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  const { run } = await import('./util.js');
  try {
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', outFile]);
  } catch {
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', quality === 'draft' ? '26' : '18', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outFile]);
  }
  if (loudnorm) {
    const tmp = `${outFile}.ln.mp4`;
    await run('ffmpeg', ['-v', 'error', '-y', '-i', outFile, '-c:v', 'copy', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '192k', tmp]);
    fs.renameSync(tmp, outFile);
  }
  return {
    file: outFile, segments: segs.length, hits, misses,
    ms: Date.now() - t0, reused: hits, rendered: misses,
  };
}
