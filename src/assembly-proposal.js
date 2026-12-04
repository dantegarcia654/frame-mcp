// Shared planning rules for the serial baseline and the three assembly workers.
import { round } from './util.js';

export const PROTOCOL_VERSION = 1;

export function rankSequence(sequence) {
  return sequence.slots.map((slot) => ({
    ...slot,
    candidates: [...slot.candidates].sort((a, b) => b.score - a.score),
  }));
}

function overlaps(candidate, previous, duration) {
  return previous && candidate.asset === previous.asset &&
    candidate.in < previous.out && round(candidate.in + duration) > previous.in;
}

export function finishSequence(ranked, request) {
  let previous = request.incoming;
  const ops = ranked.map((slot) => {
    const pick = slot.candidates.find((c) => c.asset !== previous?.asset) ||
      slot.candidates.find((c) => !overlaps(c, previous, slot.seconds)) ||
      slot.candidates[0];
    const op = {
      op: 'add_clip', track: 'V1', asset: pick.asset, in: pick.in,
      out: round(pick.in + slot.seconds), start: slot.start, label: slot.id,
      muted: request.muted,
      ...(slot.fadeIn ? { fadeIn: slot.fadeIn } : {}),
    };
    previous = { asset: op.asset, in: op.in, out: op.out, end: round(slot.start + slot.seconds) };
    return op;
  });
  return { ...request, ops, outgoing: previous };
}
