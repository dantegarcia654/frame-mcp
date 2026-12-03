// Project-scoped, replayable event history; saved atomically with project.json by the daemon.
const MAX_EVENTS = 1000;
const KINDS = new Set(['asset.imported', 'render.completed']);
const cursorFor = (p, seq) => `${p.id}:${seq}`;

export function appendProjectEvent(p, type, data) {
  if (!KINDS.has(type)) throw new Error('Unknown project event type');
  const events = p.projectEvents ||= [];
  const seq = (events.at(-1)?.seq ?? 0) + 1;
  const event = { id: cursorFor(p, seq), seq, type, project_id: p.id, timestamp: Date.now(), data: { ...data } };
  events.push(event);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  return event;
}

// A cursor belongs to one project. Reading never acknowledges or removes an event.
export function readProjectEvents(p, { cursor, limit = 50 } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('limit must be an integer from 1 to 100');
  const events = p.projectEvents || [];
  const latest = events.at(-1)?.seq ?? 0;
  const floor = events.length ? events[0].seq - 1 : 0;
  let after = 0;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !cursor.startsWith(`${p.id}:`)) throw new Error('Cursor does not belong to this project');
    const suffix = cursor.slice(p.id.length + 1);
    if (!/^(0|[1-9]\d*)$/.test(suffix) || !Number.isSafeInteger(Number(suffix))) throw new Error('Invalid event cursor');
    after = Number(suffix);
    if (after > latest) throw new Error('Cursor is ahead of the project event history');
  }
  const latest_cursor = cursorFor(p, latest);
  if (after < floor) return { project_id: p.id, events: [], reset_required: true, reset_cursor: cursorFor(p, floor), latest_cursor, has_more: true };
  const page = events.filter(e => e.seq > after).slice(0, limit);
  const next = page.at(-1)?.seq ?? after;
  return { project_id: p.id, events: page, next_cursor: cursorFor(p, next), latest_cursor, has_more: next < latest, reset_required: false };
}
