// QA / Critic: inspect the assembled table and return actionable revision tasks.
import { dur, end, projectDuration, timelineIssues, trackClips } from './project.js';
import { round } from './util.js';
import { ensurePile, refreshUsage } from './pile.js';
import { ensureTable, noteActivity } from './lego.js';

function coverage(p, track) {
  const clips = trackClips(p, track);
  const D = projectDuration(p);
  if (!D) return { gaps: [], overlaps: [], covered: 0 };
  const gaps = [], overlaps = [];
  if (!clips.length) return { gaps: [{ from: 0, to: D }], overlaps, covered: 0 };
  if (clips[0].start > 0.05) gaps.push({ from: 0, to: clips[0].start });
  for (let i = 1; i < clips.length; i++) {
    const g = clips[i].start - end(clips[i - 1]);
    if (g > 0.05) gaps.push({ from: end(clips[i - 1]), to: clips[i].start });
    if (g < -0.05) overlaps.push({ at: clips[i].start, by: -g, a: clips[i - 1].id, b: clips[i].id });
  }
  if (end(clips.at(-1)) < D - 0.05) gaps.push({ from: end(clips.at(-1)), to: D });
  const covered = clips.reduce((n, c) => n + dur(c), 0);
  return { gaps, overlaps, covered: round(covered, 3) };
}

function paletteReport(p) {
  refreshUsage(p);
  const pile = ensurePile(p);
  const colors = [];
  for (const c of p.clips) {
    const piece = c.pieceId && pile.pieces[c.pieceId];
    if (piece?.color && ['video', 'b-roll', 'image', 'motion-graphic'].includes(piece.type)) colors.push(piece.color);
  }
  const uniq = [...new Set(colors)];
  return { colors: uniq, count: uniq.length, sequence: colors };
}

export function critique(p) {
  const D = projectDuration(p);
  const v1 = coverage(p, 'V1');
  const issues = [...timelineIssues(p)];
  const tasks = [];
  const shots = trackClips(p, 'V1');
  const lengths = shots.map((c) => dur(c));
  const avg = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0;
  const pacing = {
    shots: shots.length,
    average: round(avg, 3),
    shortest: lengths.length ? round(Math.min(...lengths), 3) : 0,
    longest: lengths.length ? round(Math.max(...lengths), 3) : 0,
  };
  if (D < 4) {
    issues.push(`Timeline is only ${round(D, 2)}s; a demo cut should run longer.`);
    tasks.push({ role: 'cut', action: 'extend', why: 'The cut is too short to read as a finished piece.' });
  }
  if (v1.gaps.length) {
    issues.push(`V1 has ${v1.gaps.length} gap${v1.gaps.length === 1 ? '' : 's'}.`);
    tasks.push({ role: 'cut', action: 'close_gaps', why: 'Picture gaps read as dropped frames.', gaps: v1.gaps });
  }
  if (v1.overlaps.length) {
    issues.push(`V1 has ${v1.overlaps.length} overlap${v1.overlaps.length === 1 ? '' : 's'}.`);
    tasks.push({ role: 'cut', action: 'resolve_overlap', why: 'Two picture clips occupy the same time on V1.', overlaps: v1.overlaps });
  }
  if (pacing.longest > 4.5) {
    issues.push(`A V1 shot holds for ${pacing.longest}s.`);
    tasks.push({ role: 'cut', action: 'tighten', why: 'A shot longer than 4.5s slows the demo pacing.' });
  }
  const music = trackClips(p, 'A1');
  const sfx = trackClips(p, 'A2');
  if (!music.length) {
    issues.push('No music bed on A1.');
    tasks.push({ role: 'audio', action: 'add_music', why: 'The cut needs a music bed under the picture.' });
  } else {
    const loud = music.some((c) => (c.volume ?? 1) > 0.85);
    if (loud) {
      issues.push('Music bed is above 0.85 volume; dialogue/SFX will fight it.');
      tasks.push({ role: 'audio', action: 'duck_music', why: 'Drop the music bed to 0.42 so hits and titles read.', clipIds: music.map((c) => c.id) });
    }
  }
  if (!sfx.length) {
    issues.push('No SFX on A2.');
    tasks.push({ role: 'audio', action: 'add_sfx', why: 'Place hits on the cuts so the assembly has rhythm.' });
  }
  const titles = p.clips.filter((c) => c.kind === 'text');
  if (!titles.length) {
    issues.push('No titles or lower-thirds.');
    tasks.push({ role: 'design', action: 'add_title', why: 'Open with a title so the demo names itself.' });
  }
  const palette = paletteReport(p);
  if (palette.count > 8) {
    issues.push(`Palette uses ${palette.count} colours; tighten toward one family.`);
    tasks.push({ role: 'design', action: 'unify_palette', why: 'Too many unrelated piece colours on the table.' });
  }
  const overlays = trackClips(p, 'V2');
  if (!overlays.length) {
    issues.push('No motion overlay on V2.');
    tasks.push({ role: 'motion', action: 'add_overlay', why: 'A short overlay gives the cut a second layer.' });
  }
  const unused = Object.values(ensurePile(p).pieces).filter((x) => x.quantity.placed === 0).length;
  const report = {
    at: Date.now(),
    duration: round(D, 3),
    pacing,
    coverage: { v1 },
    audio: { music: music.length, sfx: sfx.length, musicVolume: music.map((c) => c.volume ?? 1) },
    titles: titles.length,
    overlays: overlays.length,
    palette,
    unusedPieces: unused,
    issues,
    tasks,
    pass: tasks.length === 0,
  };
  const table = ensureTable(p);
  table.qa = report;
  noteActivity(p, {
    agent: 'QA Critic', role: 'qa', kind: 'qa',
    status: report.pass ? 'ok' : 'revise',
    text: report.pass ? 'QA pass: pacing, coverage, audio and palette hold.' : `QA sent ${tasks.length} revision task${tasks.length === 1 ? '' : 's'}: ${tasks.map((t) => t.role + ':' + t.action).join(', ')}.`,
  });
  return report;
}

export function describeQa(report) {
  if (!report) return 'No QA pass yet.';
  const lines = [
    `QA ${report.pass ? 'PASS' : 'REVISE'} · ${report.duration}s · ${report.pacing.shots} shots · avg ${report.pacing.average}s`,
    `Audio: music ${report.audio.music}, sfx ${report.audio.sfx} · titles ${report.titles} · overlays ${report.overlays}`,
    `Palette: ${report.palette.colors.join(', ') || 'none tagged'}`,
  ];
  if (report.issues.length) lines.push('Issues:', ...report.issues.map((x) => `  • ${x}`));
  if (report.tasks.length) lines.push('Revision tasks:', ...report.tasks.map((t) => `  → ${t.role}: ${t.action} — ${t.why}`));
  return lines.join('\n');
}
