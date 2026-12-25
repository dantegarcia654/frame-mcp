// The Lego Table: concurrent multi-bot assembly on FRAME's single timeline.
// Bots submit revision-checked, idempotent proposals. Human edits and Pause always win.
// Protocol (from the issue #27 / PR #28 assembly experiment, generalised to every track):
//   proposal { id, agent, role, baseLaneRevisions, dependsOn?, ops }
//   exact replay of a committed id returns the original receipt
//   reusing an id with different ops is a conflict
//   a stale lane revision is a conflict; other lanes stay free
import { createHash } from 'node:crypto';
import { applyRevision } from './revisions.js';
import { uid } from './util.js';

export const ROLES = {
  director: { id: 'director', label: 'Director', lanes: ['*'] },
  librarian: { id: 'librarian', label: 'Lego Librarian', lanes: [] },
  cut: { id: 'cut', label: 'Cut Editor', lanes: ['V1'] },
  motion: { id: 'motion', label: 'Motion', lanes: ['V2', 'V3', 'V4'] },
  audio: { id: 'audio', label: 'Audio', lanes: ['A1', 'A2', 'A3'] },
  design: { id: 'design', label: 'Design', lanes: ['T1', 'T2', 'T3'] },
  qa: { id: 'qa', label: 'QA Critic', lanes: [] },
};

export const DEFAULT_LANES = {
  V1: 'cut', V2: 'motion', V3: 'motion', V4: 'motion',
  T1: 'design', T2: 'design', T3: 'design',
  A1: 'audio', A2: 'audio', A3: 'audio',
};

export const ROLE_ALIASES = {
  director: 'director', producer: 'director',
  librarian: 'librarian', 'lego librarian': 'librarian', pile: 'librarian',
  cut: 'cut', 'cut editor': 'cut', cutter: 'cut',
  motion: 'motion', animation: 'motion', 'motion/animation': 'motion',
  audio: 'audio', sound: 'audio', 'audio/sound': 'audio',
  design: 'design', style: 'design', 'design/style': 'design',
  qa: 'qa', critic: 'qa', 'qa/critic': 'qa',
};

export function canonical(value) {
  return JSON.stringify(value, (_, part) => {
    if (part === null || typeof part !== 'object' || Array.isArray(part)) return part;
    return Object.fromEntries(Object.keys(part).sort().map((k) => [k, part[k]]));
  });
}

export function digest(value) {
  return createHash('sha256').update(canonical(value) ?? 'undefined').digest('hex');
}

export function normalizeRole(role) {
  if (!role) return null;
  const key = String(role).trim().toLowerCase();
  return ROLE_ALIASES[key] || (ROLES[key] ? key : null);
}

export function ensureTable(p) {
  p.table ||= {
    enabled: false,
    enforced: false,
    timelineRevision: 0,
    lanes: { ...DEFAULT_LANES },
    laneRevisions: {},
    humanMarks: {},
    receipts: {},
    activity: [],
    qa: null,
    crew: null,
  };
  p.table.lanes ||= { ...DEFAULT_LANES };
  p.table.laneRevisions ||= {};
  p.table.humanMarks ||= {};
  p.table.receipts ||= {};
  p.table.activity ||= [];
  return p.table;
}

export function laneRevision(p, track) {
  return ensureTable(p).laneRevisions[track] || 0;
}

export function snapshotLaneRevisions(p, tracks) {
  const out = {};
  for (const t of tracks) out[t] = laneRevision(p, t);
  return out;
}

export function noteActivity(p, entry) {
  const table = ensureTable(p);
  const row = { id: uid('act_'), ts: Date.now(), status: 'ok', ...entry };
  table.activity.push(row);
  if (table.activity.length > 200) table.activity.splice(0, table.activity.length - 200);
  return row;
}

export function tracksTouched(p, ops) {
  const tracks = new Set();
  for (const op of ops || []) {
    if (op.track) tracks.add(op.track);
    if (op.tracks) for (const t of op.tracks) tracks.add(t);
    if (op.id) {
      const c = p.clips.find((x) => x.id === op.id);
      if (c) tracks.add(c.track);
    }
    for (const id of op.ids || []) {
      const c = p.clips.find((x) => x.id === id);
      if (c) tracks.add(c.track);
    }
    if (['cut_range', 'remove_silences', 'close_gaps', 'clear_track', 'style_text', 'add_captions'].includes(op.op) && !op.track && !op.tracks) {
      if (op.op === 'add_captions' || op.op === 'style_text') tracks.add(op.track || 'T1');
      else if (op.op === 'remove_silences') tracks.add(op.track || 'V1');
      else for (const t of p.tracks) tracks.add(t);
    }
    if (op.op === 'add_clip' && !op.track) {
      const asset = p.assets[op.asset];
      tracks.add(asset?.kind === 'audio' ? 'A1' : 'V1');
    }
    if (op.op === 'add_text' && !op.track) tracks.add('T1');
    if (op.op === 'add_effect' && !op.track) tracks.add('V2');
  }
  return [...tracks];
}

function roleMayTouch(role, track, lanes) {
  if (!role) return false;
  if (role === 'director') return true;
  const owner = lanes[track];
  if (!owner) return ROLES[role]?.lanes?.includes(track) || ROLES[role]?.lanes?.includes('*');
  return owner === role;
}

export function bumpTracks(p, tracks, { human = false } = {}) {
  const table = ensureTable(p);
  table.timelineRevision += 1;
  for (const track of new Set(tracks.filter(Boolean))) {
    table.laneRevisions[track] = (table.laneRevisions[track] || 0) + 1;
    if (human) table.humanMarks[track] = table.laneRevisions[track];
    if (!table.lanes[track] && DEFAULT_LANES[track]) table.lanes[track] = DEFAULT_LANES[track];
  }
  return table.timelineRevision;
}

export function stampClipMeta(p, clipIds, op, agent) {
  for (const id of clipIds || []) {
    const c = p.clips.find((x) => x.id === id);
    if (!c) continue;
    if (op.pieceId) c.pieceId = op.pieceId;
    if (op.agent || agent) c.agent = op.agent || agent;
    if (op.role) c.role = op.role;
  }
}

/**
 * Commit one proposal atomically.
 * Returns { ok, replay, receipt, results, conflict }.
 * Throws only for malformed input; conflicts are returned so callers can report them.
 */
export function commitProposal(p, proposal, ctx = {}) {
  const table = ensureTable(p);
  if (!proposal || typeof proposal !== 'object') throw new Error('A proposal needs {id, agent, role, ops}.');
  const id = String(proposal.id || '').trim();
  if (!/^[a-z0-9][a-z0-9_.:-]{0,80}$/i.test(id)) throw new Error('Proposal id must be a stable identifier.');
  if (!Array.isArray(proposal.ops) || !proposal.ops.length) throw new Error('A proposal needs ops: [{op, ...}].');
  const role = normalizeRole(proposal.role || proposal.agent);
  if (!role) throw new Error(`Unknown role "${proposal.role || proposal.agent}". Roles: ${Object.keys(ROLES).join(', ')}.`);
  const agent = String(proposal.agent || ROLES[role].label);
  const body = {
    id, agent, role,
    baseLaneRevisions: proposal.baseLaneRevisions || {},
    dependsOn: proposal.dependsOn || [],
    ops: proposal.ops,
  };
  const hash = digest(body);
  const existing = table.receipts[id];
  if (existing) {
    if (existing.digest !== hash) {
      noteActivity(p, { agent, role, kind: 'conflict', status: 'conflict', text: `Proposal ${id} was reused with different operations.` });
      return { ok: false, conflict: 'id_reuse', error: `Proposal "${id}" was already committed with different operations.`, receipt: existing };
    }
    noteActivity(p, { agent, role, kind: 'replay', text: `Replayed proposal ${id} (idempotent).` });
    return { ok: true, replay: true, receipt: existing, results: existing.results };
  }
  if (p.paused) {
    noteActivity(p, { agent, role, kind: 'paused', status: 'blocked', text: `Pause blocked proposal ${id}.` });
    return { ok: false, conflict: 'paused', error: 'The user paused the table. Bot proposals wait.' };
  }
  for (const dep of body.dependsOn) {
    if (!table.receipts[dep]) {
      noteActivity(p, { agent, role, kind: 'conflict', status: 'conflict', text: `Proposal ${id} depends on missing ${dep}.` });
      return { ok: false, conflict: 'dependency', error: `Proposal "${id}" depends on "${dep}", which is not committed.` };
    }
  }
  const tracks = tracksTouched(p, body.ops);
  if (table.enforced) {
    for (const track of tracks) {
      if (!roleMayTouch(role, track, table.lanes)) {
        const owner = table.lanes[track] || 'unassigned';
        noteActivity(p, { agent, role, kind: 'conflict', status: 'conflict', text: `${agent} cannot edit ${track} (owned by ${owner}).` });
        return { ok: false, conflict: 'lane', error: `${ROLES[role].label} cannot edit ${track}; that lane belongs to ${owner}.` };
      }
    }
    for (const track of tracks) {
      const base = body.baseLaneRevisions[track];
      const now = laneRevision(p, track);
      if (base == null) {
        return { ok: false, conflict: 'revision', error: `Proposal "${id}" must include baseLaneRevisions.${track} (now ${now}).` };
      }
      if (Number(base) !== now) {
        const human = (table.humanMarks[track] || 0) > Number(base);
        noteActivity(p, { agent, role, kind: 'conflict', status: 'conflict', text: `${track} moved from r${base} to r${now}${human ? ' after a human edit' : ''}.` });
        return {
          ok: false, conflict: human ? 'human' : 'revision',
          error: human
            ? `Human edit on ${track} takes priority. Re-read the table (lane revision ${now}) before proposing again.`
            : `${track} is at lane revision ${now}, proposal was based on ${base}. Re-read and retry.`,
          lane: track, expected: Number(base), actual: now,
        };
      }
    }
  }

  const results = [];
  const clipIds = [];
  const revisions = [];
  for (const op of body.ops) {
    const stamped = { ...op, agent: op.agent || agent, role };
    const r = applyRevision(p, stamped, ctx, { type: 'agent', name: agent });
    stampClipMeta(p, r.clipIds, stamped, agent);
    results.push(r);
    clipIds.push(...(r.clipIds || []));
    if (r.revision) revisions.push(r.revision);
  }
  bumpTracks(p, tracksTouched(p, body.ops));
  const receipt = {
    id, digest: hash, agent, role, at: Date.now(),
    tracks, clipIds, results: results.map((r) => ({ text: r.text, clipIds: r.clipIds, t: r.t })),
    laneRevisions: snapshotLaneRevisions(p, tracks),
    timelineRevision: table.timelineRevision,
  };
  table.receipts[id] = receipt;
  noteActivity(p, { agent, role, kind: 'commit', text: `${agent} committed ${id} on ${tracks.join(', ') || 'the table'} · ${clipIds.length} clip${clipIds.length === 1 ? '' : 's'}.`, clipIds });
  return { ok: true, replay: false, receipt, results, revisions, clipIds };
}

export function assignLanes(p, lanes = {}) {
  const table = ensureTable(p);
  table.enabled = true;
  table.enforced = true;
  table.lanes = { ...DEFAULT_LANES, ...table.lanes, ...lanes };
  noteActivity(p, { agent: 'Director', role: 'director', kind: 'plan', text: `Lanes assigned: ${Object.entries(table.lanes).map(([t, r]) => `${t}→${r}`).join(', ')}` });
  return table;
}

export function tableStatus(p) {
  const table = ensureTable(p);
  return {
    enabled: table.enabled,
    enforced: table.enforced,
    paused: !!p.paused,
    timelineRevision: table.timelineRevision,
    lanes: table.lanes,
    laneRevisions: table.laneRevisions,
    humanMarks: table.humanMarks,
    receipts: Object.keys(table.receipts).length,
    activity: table.activity.slice(-40),
    qa: table.qa,
    crew: table.crew,
    roles: Object.values(ROLES).map((r) => ({ id: r.id, label: r.label, lanes: r.lanes })),
  };
}
