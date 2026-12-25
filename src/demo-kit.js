// Self-contained demo Lego Pile. ffmpeg synthesizes colour-coded picture, graphics, SFX and a music bed.
import fs from 'node:fs';
import path from 'node:path';
import { mkdirp, run } from './util.js';

const W = 1280, H = 720, FPS = 30;

async function ff(args) {
  await run('ffmpeg', ['-v', 'error', '-y', ...args]);
}

function colorClip(file, color, seconds, label) {
  return ff([
    '-f', 'lavfi', '-i', `color=c=${color}:s=${W}x${H}:r=${FPS}:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=f=0:d=${seconds}`,
    '-vf', `drawtext=text='${label}':fontcolor=white:fontsize=64:borderw=3:bordercolor=black:x=(w-text_w)/2:y=(h-text_h)/2`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'aac', '-b:a', '96k', '-shortest', file,
  ]);
}

function barsClip(file, c1, c2, seconds, label) {
  return ff([
    '-f', 'lavfi', '-i', `color=c=${c1}:s=${W}x${H}:r=${FPS}:d=${seconds}`,
    '-f', 'lavfi', '-i', `color=c=${c2}:s=${W}x${H}:r=${FPS}:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=f=0:d=${seconds}`,
    '-filter_complex', `[0:v][1:v]blend=all_expr='if(gt(mod(X+T*80,160),80),A,B)'[v];[v]drawtext=text='${label}':fontcolor=white:fontsize=52:borderw=3:bordercolor=black:x=(w-text_w)/2:y=h*0.78[vo]`,
    '-map', '[vo]', '-map', '2:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '20',
    '-c:a', 'aac', '-b:a', '96k', '-shortest', file,
  ]);
}

function still(file, color, label) {
  return ff([
    '-f', 'lavfi', '-i', `color=c=${color}:s=${W}x${H}:d=1`,
    '-vf', `drawtext=text='${label}':fontcolor=white:fontsize=56:borderw=3:bordercolor=black:x=(w-text_w)/2:y=(h-text_h)/2`,
    '-frames:v', '1', file,
  ]);
}

function tone(file, freq, seconds, volume = 0.4) {
  return ff([
    '-f', 'lavfi', '-i', `sine=f=${freq}:d=${seconds}`,
    '-af', `volume=${volume},afade=t=in:d=0.02,afade=t=out:st=${Math.max(0.05, seconds - 0.08)}:d=0.08`,
    '-c:a', 'aac', '-b:a', '128k', file,
  ]);
}

function musicBed(file, seconds) {
  return ff([
    '-f', 'lavfi', '-i', `sine=f=196:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=f=247:d=${seconds}`,
    '-f', 'lavfi', '-i', `sine=f=294:d=${seconds}`,
    '-filter_complex', `[0:a]volume=0.55[a0];[1:a]volume=0.38[a1];[2:a]volume=0.32[a2];[a0][a1][a2]amix=inputs=3:normalize=0,afade=t=in:d=0.3,afade=t=out:st=${seconds - 0.6}:d=0.6`,
    '-c:a', 'aac', '-b:a', '160k', file,
  ]);
}

export const DEMO_SPEC = [
  { file: 'hook_crimson.mp4', kind: 'video', make: (f) => colorClip(f, '0xC81E3A', 2.4, 'HOOK'), piece: { name: 'Crimson hook', type: 'video', color: 'red', tone: 'warm', stock: 2, tags: ['hook', 'open', 'warm'], palette: ['#C81E3A'] } },
  { file: 'amber_build.mp4', kind: 'video', make: (f) => colorClip(f, '0xE08A1E', 2.2, 'BUILD'), piece: { name: 'Amber build', type: 'video', color: 'orange', tone: 'warm', stock: 2, tags: ['build', 'warm'], palette: ['#E08A1E'] } },
  { file: 'gold_turn.mp4', kind: 'video', make: (f) => colorClip(f, '0xE0C040', 2.0, 'TURN'), piece: { name: 'Gold turn', type: 'b-roll', color: 'yellow', tone: 'warm', stock: 2, tags: ['b-roll', 'turn'], palette: ['#E0C040'] } },
  { file: 'forest_make.mp4', kind: 'video', make: (f) => barsClip(f, '0x1F7A4D', '0x0E3D28', 2.4, 'MAKE'), piece: { name: 'Forest make', type: 'video', color: 'green', tone: 'cool', stock: 2, tags: ['make', 'process'], palette: ['#1F7A4D'] } },
  { file: 'teal_demo.mp4', kind: 'video', make: (f) => colorClip(f, '0x1AA6A6', 2.2, 'DEMO'), piece: { name: 'Teal demo', type: 'video', color: 'cyan', tone: 'cool', stock: 2, tags: ['demo', 'product'], palette: ['#1AA6A6'] } },
  { file: 'navy_proof.mp4', kind: 'video', make: (f) => barsClip(f, '0x1E3A8A', '0x0B1B44', 2.0, 'PROOF'), piece: { name: 'Navy proof', type: 'b-roll', color: 'blue', tone: 'cool', stock: 2, tags: ['proof', 'b-roll'], palette: ['#1E3A8A'] } },
  { file: 'violet_lift.mp4', kind: 'video', make: (f) => colorClip(f, '0x7C3AED', 2.0, 'LIFT'), piece: { name: 'Violet lift', type: 'video', color: 'purple', tone: 'cool', stock: 1, tags: ['lift'], palette: ['#7C3AED'] } },
  { file: 'magenta_payoff.mp4', kind: 'video', make: (f) => colorClip(f, '0xC026A0', 2.4, 'PAYOFF'), piece: { name: 'Magenta payoff', type: 'video', color: 'magenta', tone: 'high-contrast', stock: 2, tags: ['payoff', 'end'], palette: ['#C026A0'] } },
  { file: 'white_flash.mp4', kind: 'video', make: (f) => colorClip(f, '0xF4F4F4', 0.6, 'FLASH'), piece: { name: 'White flash', type: 'b-roll', color: 'white', tone: 'high-contrast', stock: 3, tags: ['flash', 'hit'], palette: ['#F4F4F4'] } },
  { file: 'overlay_bar.mp4', kind: 'video', make: (f) => barsClip(f, '0x111111', '0xF4F4F4', 1.8, 'OVERLAY'), piece: { name: 'Motion overlay bar', type: 'motion-graphic', color: 'white', tone: 'high-contrast', stock: 2, tags: ['overlay', 'motion'], palette: ['#111111', '#F4F4F4'] } },
  { file: 'still_crimson.jpg', kind: 'image', make: (f) => still(f, '0xC81E3A', 'STILL RED'), piece: { name: 'Crimson still', type: 'image', color: 'red', tone: 'warm', duration: 2, stock: 2, tags: ['still', 'red'] } },
  { file: 'still_teal.jpg', kind: 'image', make: (f) => still(f, '0x1AA6A6', 'STILL TEAL'), piece: { name: 'Teal still', type: 'image', color: 'cyan', tone: 'cool', duration: 2, stock: 2, tags: ['still', 'teal'] } },
  { file: 'music_bed.m4a', kind: 'audio', make: (f) => musicBed(f, 16), piece: { name: 'Demo music bed', type: 'music', color: 'neutral', tone: 'muted', stock: 1, tags: ['music', 'bed'] } },
  { file: 'sfx_whoosh.m4a', kind: 'audio', make: (f) => tone(f, 420, 0.35, 0.5), piece: { name: 'Whoosh', type: 'sfx', color: 'neutral', tone: 'neutral', stock: 4, tags: ['sfx', 'whoosh'] } },
  { file: 'sfx_hit.m4a', kind: 'audio', make: (f) => tone(f, 180, 0.22, 0.7), piece: { name: 'Hit', type: 'sfx', color: 'neutral', tone: 'high-contrast', stock: 4, tags: ['sfx', 'hit'] } },
  { file: 'sfx_click.m4a', kind: 'audio', make: (f) => tone(f, 880, 0.12, 0.45), piece: { name: 'Click', type: 'sfx', color: 'neutral', tone: 'neutral', stock: 4, tags: ['sfx', 'click'] } },
  { file: 'voice_sting.m4a', kind: 'audio', make: (f) => tone(f, 520, 0.8, 0.35), piece: { name: 'Voice sting', type: 'voice', color: 'neutral', tone: 'neutral', stock: 2, tags: ['voice', 'sting'] } },
];

export async function synthesizeDemoKit(dir) {
  mkdirp(dir);
  const files = [];
  for (const item of DEMO_SPEC) {
    const file = path.join(dir, item.file);
    if (!fs.existsSync(file) || fs.statSync(file).size < 200) await item.make(file);
    files.push({ ...item, path: file });
  }
  return files;
}
