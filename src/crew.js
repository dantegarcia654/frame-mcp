// The Grok Bot crew: seven rule-based roles assembling a demo cut on the Lego Table.
// No model calls and no API keys. Each placement is a revision-checked proposal.
import { searchPile, placeOps, inspectPiece, refreshUsage } from './pile.js';
import { ensureTable, snapshotLaneRevisions, ROLES } from './lego.js';
import { critique, describeQa } from './qa.js';
import { sleep } from './util.js';
import { projectDuration, trackClips, end } from './project.js';

const pick = (p, query) => searchPile(p, { available: true, ...query }).pieces[0];

async function propose(api, p, role, id, ops, dependsOn = []) {
  const tracks = [...new Set(ops.flatMap((op) => {
    if (op.track) return [op.track];
    if (op.id) return [p.clips.find((c) => c.id === op.id)?.track].filter(Boolean);
    return [];
  }))];
  return api.propose({
    id, agent: ROLES[role].label, role, dependsOn,
    baseLaneRevisions: snapshotLaneRevisions(p, tracks.length ? tracks : ['V1']),
    ops,
  });
}

export async function runCrew(p, api, { pace = 140 } = {}) {
  const table = ensureTable(p);
  table.crew = { state: 'running', startedAt: Date.now(), step: 'director' };
  const wait = async (step) => { table.crew.step = step; api.emit(); if (pace) await sleep(pace); if (p.paused) throw new Error('paused'); };

  await api.note('Director', 'director', 'plan', 'Seven-bot crew: Librarian indexes the pile, Cut lays V1, Motion overlays V2, Audio beds A1/A2, Design titles T1/T2, QA critiques, specialists revise.');
  api.assignLanes();
  await wait('librarian');

  await api.note('Lego Librarian', 'librarian', 'decision', `Pile holds ${Object.keys(p.pile?.pieces || {}).length} pieces. Cut will search by type, colour and availability.`);
  await wait('cut');

  const sequence = [
    { q: { type: 'video', color: 'red' }, dur: 2.2 },
    { q: { type: 'video', color: 'orange' }, dur: 2.0 },
    { q: { type: 'b-roll', color: 'yellow' }, dur: 1.8 },
    { q: { type: 'video', color: 'green' }, dur: 2.2 },
    { q: { type: 'video', color: 'cyan' }, dur: 2.0 },
    { q: { type: 'b-roll', color: 'blue' }, dur: 1.8 },
    { q: { type: 'video', color: 'magenta' }, dur: 2.2 },
  ];
  let t = 0;
  const cutIds = [];
  for (let i = 0; i < sequence.length; i++) {
    const piece = pick(p, sequence[i].q);
    if (!piece) continue;
    const ops = placeOps(p, piece, { start: t, duration: Math.min(sequence[i].dur, piece.duration || sequence[i].dur), track: 'V1', muted: true });
    const r = await propose(api, p, 'cut', `cut.v1.${i + 1}`, ops, i ? [`cut.v1.${i}`] : []);
    if (!r.ok) throw new Error(r.error);
    cutIds.push(`cut.v1.${i + 1}`);
    t += Math.min(sequence[i].dur, piece.duration || sequence[i].dur);
    refreshUsage(p);
    await wait('cut');
  }

  await api.note('Cut Editor', 'cut', 'decision', `V1 picture locked: ${trackClips(p, 'V1').length} shots, ${projectDuration(p).toFixed(2)}s.`);
  await wait('motion');

  const overlay = pick(p, { type: 'motion-graphic' }) || pick(p, { type: 'image' });
  if (overlay) {
    const ops = overlay.asset
      ? placeOps(p, overlay, { start: 4.2, duration: 1.8, track: 'V2', scale: 0.38, x: 0.28, y: -0.22, opacity: 0.92 })
      : placeOps(p, overlay, { start: 4.2, duration: 1.6, track: 'V2' });
    const r = await propose(api, p, 'motion', 'motion.v2.1', ops, cutIds.slice(-1));
    if (!r.ok) throw new Error(r.error);
    await wait('motion');
  }
  // Keep the demo export on picture + text + audio. Effect clips stay in the pile for the human to place.

  await wait('audio');
  const music = pick(p, { type: 'music' });
  if (music) {
    const D = projectDuration(p);
    const r = await propose(api, p, 'audio', 'audio.music', placeOps(p, music, { start: 0, duration: Math.min(D, music.duration || D), track: 'A1', volume: 1, fadeIn: 0.3, fadeOut: 0.5 }), cutIds.slice(-1));
    if (!r.ok) throw new Error(r.error);
    await wait('audio');
  }
  const hits = searchPile(p, { type: 'sfx', available: true }).pieces;
  let sfxN = 0;
  for (const clip of trackClips(p, 'V1').slice(1)) {
    const piece = hits[sfxN % Math.max(1, hits.length)];
    if (!piece) break;
    const r = await propose(api, p, 'audio', `audio.sfx.${sfxN + 1}`, placeOps(p, piece, { start: Math.max(0, clip.start - 0.04), track: 'A2', volume: 0.9 }), ['audio.music']);
    if (!r.ok) break;
    sfxN++;
    await wait('audio');
  }

  await wait('design');
  const title = inspectSafe(p, 'pk_title_open') || pick(p, { type: 'title' });
  if (title) {
    const r = await propose(api, p, 'design', 'design.title', placeOps(p, title, { start: 0.15, duration: 2.0, track: 'T1' }), cutIds.slice(0, 1));
    if (!r.ok) throw new Error(r.error);
    await wait('design');
  }
  const lower = inspectSafe(p, 'pk_lt_cut') || pick(p, { type: 'lower-third' });
  if (lower) {
    const r = await propose(api, p, 'design', 'design.lower', placeOps(p, lower, { start: 2.4, duration: 2.2, track: 'T2' }), ['design.title']);
    if (!r.ok) throw new Error(r.error);
    await wait('design');
  }
  const endCard = inspectSafe(p, 'pk_title_end');
  if (endCard) {
    const D = projectDuration(p);
    const r = await propose(api, p, 'design', 'design.end', placeOps(p, endCard, { start: Math.max(0, D - 2), duration: 1.9, track: 'T1' }), ['design.lower']);
    if (!r.ok) api.note('Design', 'design', 'note', r.error);
    await wait('design');
  }

  await wait('qa');
  let report = critique(p);
  api.note('QA Critic', 'qa', report.pass ? 'decision' : 'question', describeQa(report));
  api.emit();

  if (!report.pass) {
    await wait('revise');
    for (const task of report.tasks) {
      if (p.paused) throw new Error('paused');
      if (task.action === 'duck_music') {
        const musicClips = trackClips(p, 'A1');
        if (musicClips.length) {
          const r = await propose(api, p, 'audio', 'audio.duck', musicClips.map((c) => ({ op: 'update_clip', id: c.id, volume: 0.42, ripple: false })), ['audio.music']);
          if (!r.ok) api.note('Audio', 'audio', 'note', r.error);
        }
      }
      if (task.action === 'add_title' && title) {
        await propose(api, p, 'design', 'design.title.retry', placeOps(p, title, { start: 0.1, duration: 2, track: 'T1' }));
      }
      if (task.action === 'add_overlay' && overlay) {
        await propose(api, p, 'motion', 'motion.v2.retry', placeOps(p, overlay, { start: 3.5, duration: 1.6, track: 'V2', scale: 0.4 }));
      }
      if (task.action === 'close_gaps') {
        await propose(api, p, 'cut', 'cut.close', [{ op: 'close_gaps', track: 'V1' }]);
      }
      await wait('revise');
    }
    report = critique(p);
    api.note('QA Critic', 'qa', 'decision', `Second pass. ${describeQa(report)}`);
  }

  refreshUsage(p);
  table.crew = { state: 'done', startedAt: table.crew.startedAt, endedAt: Date.now(), step: 'done', duration: projectDuration(p), qa: report.pass };
  api.emit();
  return { duration: projectDuration(p), clips: p.clips.length, qa: report, pieces: Object.keys(p.pile?.pieces || {}).length };
}

function inspectSafe(p, id) {
  try { return inspectPiece(p, id); } catch { return null; }
}
