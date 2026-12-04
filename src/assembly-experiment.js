import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { end, trackClips } from './project.js';
import { finishSequence, PROTOCOL_VERSION, rankSequence } from './assembly-proposal.js';
import { round } from './util.js';

export const ASSEMBLY_EXPERIMENT = process.env.FRAME_ASSEMBLY_EXPERIMENT === '1';

function digest(value) {
  const encoded = JSON.stringify(value, (_, part) => {
    if (part === null || typeof part !== 'object' || Array.isArray(part)) return part;
    return Object.fromEntries(Object.keys(part).sort().map((key) => [key, part[key]]));
  });
  return createHash('sha256').update(encoded ?? 'undefined').digest('hex');
}
const trackRevision = (project) => digest(trackClips(project, 'V1'));
const validId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id);

function ensureWindow(project, id, from, to) {
  const asset = Object.hasOwn(project.assets, id) && project.assets[id];
  if (asset?.kind !== 'video' || !Number.isFinite(asset.duration) ||
    !Number.isFinite(from) || from < 0 || to > asset.duration) {
    throw new Error(`Invalid source window on ${id}; use an imported video and in-bounds source times.`);
  }
}

function planAssembly(project, manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.sequences) || manifest.sequences.length !== 3) {
    throw new Error('Manifest version 1 requires three ordered sequences.');
  }
  if (manifest.muted !== undefined && typeof manifest.muted !== 'boolean') throw new Error('Manifest muted must be a boolean.');
  const sequenceIds = new Set();
  const slotIds = new Set();
  let start = 0;
  const sequences = manifest.sequences.map((sequence) => {
    if (!validId(sequence?.id) || sequenceIds.has(sequence.id)) throw new Error('Sequence ids must be unique identifiers.');
    if (!Array.isArray(sequence.slots) || !sequence.slots.length || sequence.slots.length > 25) {
      throw new Error(`Sequence ${sequence.id} needs 1–25 slots.`);
    }
    const transition = sequence.transition ?? 'cut';
    if (!['cut', 'fade-in'].includes(transition)) throw new Error(`Invalid transition for ${sequence.id}.`);
    sequenceIds.add(sequence.id);
    const slots = sequence.slots.map((slot, index) => {
      if (!validId(slot?.id) || slotIds.has(slot.id)) throw new Error('Slot ids must be unique identifiers.');
      if (!Number.isFinite(slot.seconds) || slot.seconds < 0.1 || slot.seconds > 30) {
        throw new Error(`Slot ${slot.id} duration must be 0.1–30 seconds.`);
      }
      if (!Array.isArray(slot.candidates) || !slot.candidates.length || slot.candidates.length > 20) {
        throw new Error(`Slot ${slot.id} needs 1–20 indexed candidates.`);
      }
      slotIds.add(slot.id);
      const seconds = round(slot.seconds);
      const candidates = slot.candidates.map((candidate) => {
        if (!validId(candidate?.asset) || !Number.isFinite(candidate.in) || candidate.in < 0 ||
          !Number.isFinite(candidate.score) || candidate.score < 0 || candidate.score > 1) {
          throw new Error(`Slot ${slot.id} needs asset ids, source times and scores between 0 and 1.`);
        }
        const from = round(candidate.in);
        ensureWindow(project, candidate.asset, from, round(from + seconds));
        return { asset: candidate.asset, in: from, score: candidate.score };
      });
      const fadeIn = index === 0 && transition === 'fade-in' ? round(Math.min(0.15, seconds / 2)) : 0;
      const planned = { id: slot.id, start, seconds, fadeIn, candidates };
      start = round(start + seconds);
      return planned;
    });
    return { id: sequence.id, slots };
  });
  return { sequences, muted: manifest.muted ?? true };
}

function getRequest(job, sequence) {
  const predecessor = job.receipts.at(-1);
  return {
    version: PROTOCOL_VERSION, id: `${job.id}:${sequence.id}`, sequence: sequence.id,
    baseRevision: job.trackRevision, predecessor: predecessor?.id ?? null,
    incoming: predecessor?.outgoing ?? null, muted: job.plan.muted,
  };
}

// A proposal can be replayed after delivery or a daemon restart. Only an exact replay succeeds.
export function validateAssemblyProposal(project, job, proposal) {
  const existing = job.receipts.find((receipt) => receipt.id === proposal.id);
  if (existing) {
    if (existing.digest !== digest(proposal)) throw new Error('Proposal id was reused for different operations.');
    return false;
  }
  const sequence = job.plan.sequences[job.receipts.length];
  if (!sequence) throw new Error('No sequence is waiting for a proposal.');
  const request = getRequest(job, sequence);
  const { ops, outgoing, ...envelope } = proposal;
  if (digest(envelope) !== digest(request)) throw new Error('Proposal version, sequence or dependency did not match.');
  if (trackRevision(project) !== request.baseRevision) throw new Error('V1 changed during assembly. Restore the expected timeline before resuming.');
  // Rebuild the allowed operations from the approved manifest. A worker cannot rewrite the track,
  // change the duration, use a different source window or attach extra operations.
  if (!Array.isArray(ops) || ops.length !== sequence.slots.length) throw new Error('Proposal did not cover its sequence.');
  ops.forEach((op, index) => {
    const slot = sequence.slots[index];
    const expected = {
      op: 'add_clip', track: 'V1', asset: op.asset, in: op.in, out: round(op.in + slot.seconds),
      start: slot.start, label: slot.id, muted: job.plan.muted,
      ...(slot.fadeIn ? { fadeIn: slot.fadeIn } : {}),
    };
    if (!slot.candidates.some((c) => c.asset === op.asset && c.in === op.in) || digest(op) !== digest(expected)) {
      throw new Error(`Invalid proposed edit for slot ${slot.id}.`);
    }
    ensureWindow(project, op.asset, op.in, op.out);
  });
  const last = ops.at(-1);
  if (digest(outgoing) !== digest({ asset: last.asset, in: last.in, out: last.out, end: round(last.start + sequence.slots.at(-1).seconds) })) {
    throw new Error('Invalid continuity handoff.');
  }
  return true;
}

function startWorker(sequence) {
  const worker = new Worker(new URL('./assembly-worker.js', import.meta.url), { workerData: sequence });
  const result = new Promise((resolve) => {
    worker.once('message', (proposal) => resolve({ proposal }));
    worker.once('error', (error) => resolve({ error }));
    worker.once('exit', () => resolve({ error: new Error('Worker exited before delivering its proposal.') }));
  });
  return {
    async propose(request) {
      worker.postMessage(request);
      const { proposal, error } = await result;
      if (error) throw error;
      return proposal;
    },
    close: () => worker.terminate(),
  };
}

async function requestProposal(worker, request, timeoutMs) {
  let timeout;
  try {
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Worker proposal timed out.')), timeoutMs);
    });
    return await Promise.race([worker.propose(request), deadline]);
  } finally {
    clearTimeout(timeout);
  }
}

function measureContinuity(project) {
  const clips = trackClips(project, 'V1');
  const seams = clips.slice(1).map((clip, index) => {
    const previous = clips[index];
    return { repeat: previous.asset === clip.asset, gap: Math.abs(clip.start - end(previous)) >= 0.001 };
  });
  return { seams: seams.length, repeatedSourceSeams: seams.filter((s) => s.repeat).length,
    timingErrors: seams.filter((s) => s.gap).length };
}

function status(project, job, running) {
  if (!job) return { state: project.paused ? 'paused' : 'idle' };
  const { id, mode, effectiveMode, receipts, firstCommitAt, completedAt, startedAt, conflicts, fallback } = job;
  return {
    id, mode, effectiveMode, fallback, conflicts,
    state: running ? 'running' : completedAt ? 'done' : project.paused ? 'paused' : 'interrupted',
    committed: receipts.map(({ sequence, clipIds }) => ({ sequence, clipIds })),
    firstEditMs: firstCommitAt == null ? null : firstCommitAt - startedAt,
    roughCutMs: completedAt == null ? null : completedAt - startedAt,
    inferenceCalls: 0, inferenceCostUsd: 0,
    continuity: job.continuity,
  };
}

export function createAssemblyRunner({ persist, commit, launchWorker = startWorker, workerTimeoutMs = 5000 }) {
  const running = new Set();
  return async (project, args) => {
    if (!ASSEMBLY_EXPERIMENT) throw new Error('The experimental assembly tool is disabled.');
    const action = args.action ?? 'run';
    let job = project.assemblyExperiment;
    if (action === 'status') return status(project, job, running.has(project.id));
    if (action !== 'run') throw new Error('Assembly action must be run or status.');
    if (!validId(args.run_id)) throw new Error('Provide a stable run_id to start or resume an assembly.');
    const mode = args.mode ?? job?.mode ?? 'parallel';
    if (!['parallel', 'single'].includes(mode)) throw new Error('Assembly mode must be parallel or single.');
    const limit = args.max_sequences ?? 3;
    if (!Number.isInteger(limit) || limit < 1 || limit > 3) throw new Error('max_sequences must be 1–3.');
    const plan = args.manifest === undefined ? job?.plan : planAssembly(project, args.manifest);
    if (!plan) throw new Error('A version 1 assembly manifest is required to start.');
    if (job && (job.id !== args.run_id || job.mode !== mode || digest(job.plan) !== digest(plan))) {
      throw new Error('This project has a different assembly run or manifest. Use its original inputs or a fresh project.');
    }
    if (running.has(project.id) || job?.completedAt || project.paused) return status(project, job, running.has(project.id));
    if (!job) {
      if (trackClips(project, 'V1').length) throw new Error('Start assembly on an empty V1 track.');
      job = { id: args.run_id, mode, effectiveMode: mode, plan, receipts: [], startedAt: Date.now(),
        trackRevision: trackRevision(project), conflicts: 0, continuity: measureContinuity(project) };
      persist(project, job);
    }
    running.add(project.id);
    const workers = new Map();
    try {
      const pending = job.plan.sequences.slice(job.receipts.length, job.receipts.length + limit);
      if (job.effectiveMode === 'parallel') {
        try {
          for (const sequence of pending) workers.set(sequence.id, launchWorker(sequence));
        } catch {
          job = { ...job, effectiveMode: 'single', fallback: 'Worker startup failed.' };
          persist(project, job);
        }
      }
      for (const sequence of pending) {
        if (project.paused) break;
        const request = getRequest(job, sequence);
        let proposal;
        if (job.effectiveMode === 'parallel') {
          try {
            proposal = await requestProposal(workers.get(sequence.id), request, workerTimeoutMs);
          } catch {
            job = { ...job, effectiveMode: 'single', fallback: 'Worker stopped before delivery.' };
            persist(project, job);
          }
        }
        proposal ??= finishSequence(rankSequence(sequence), request);
        if (project.paused) break;
        let fresh;
        try {
          fresh = validateAssemblyProposal(project, job, proposal);
        } catch (error) {
          job = { ...job, conflicts: job.conflicts + 1 };
          persist(project, job);
          throw error;
        }
        if (fresh) {
          job = commit(project, proposal, (draft, clipIds, at) => {
            const receipts = [...job.receipts, { id: proposal.id, sequence: sequence.id, digest: digest(proposal), clipIds, outgoing: proposal.outgoing }];
            return { ...job, receipts, trackRevision: trackRevision(draft), continuity: measureContinuity(draft), firstCommitAt: job.firstCommitAt ?? at,
              completedAt: receipts.length === job.plan.sequences.length ? at : null };
          });
        }
        // Leave the event loop open for the existing Pause and timeline controls between commits.
        await new Promise((resolve) => setImmediate(resolve));
      }
      return status(project, job, false);
    } finally {
      await Promise.allSettled([...workers.values()].map((worker) => worker.close()));
      running.delete(project.id);
    }
  };
}
