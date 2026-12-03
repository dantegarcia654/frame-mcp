import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendProjectEvent, readProjectEvents } from '../src/project-events.js';

const project = id => ({ id });
const append = (p, id) => appendProjectEvent(p, 'asset.imported', { asset_id: id, kind: 'video' });

test('legacy project starts empty; event ids survive serialization', () => {
  const p = project('p_a');
  const empty = readProjectEvents(p);
  assert.equal(empty.next_cursor, 'p_a:0');
  assert.deepEqual(empty.events, []);
  append(p, 'a1');
  const restored = JSON.parse(JSON.stringify(p));
  assert.equal(readProjectEvents(restored, { cursor: empty.next_cursor }).events[0].id, 'p_a:1');
  assert.equal(append(restored, 'a2').id, 'p_a:2');
});

test('independent readers replay without consuming; pages do not skip events', () => {
  const p = project('p_a');
  append(p, 'a1');
  appendProjectEvent(p, 'render.completed', { render_id: 'r1' });
  append(p, 'a2');
  const a = readProjectEvents(p, { limit: 1 });
  assert.equal(a.has_more, true);
  assert.equal(a.latest_cursor, 'p_a:3');
  assert.deepEqual(readProjectEvents(p, { limit: 1 }), a);
  const b = readProjectEvents(p, { cursor: a.next_cursor });
  assert.deepEqual(b.events.map(e => e.id), ['p_a:2', 'p_a:3']);
  assert.equal(b.has_more, false);
  assert.deepEqual(readProjectEvents(p, { cursor: b.next_cursor }).events, []);
});

test('rejects cross-project, malformed and ahead cursors; validates page bounds', () => {
  const p = project('p_a');
  for (const cursor of ['p_b:0', 'p_a:-1', 'p_a:01', 'p_a:1', 'p_a:1e0', null]) assert.throws(() => readProjectEvents(p, { cursor }));
  for (const limit of [0, 101, 1.5, '1']) assert.throws(() => readProjectEvents(p, { limit }));
});

test('bounded history reports gaps and supports explicit replay recovery', () => {
  const p = project('p_a');
  for (let i = 1; i <= 1001; i++) append(p, `a${i}`);
  assert.equal(p.projectEvents.length, 1000);
  const gap = readProjectEvents(p, { cursor: 'p_a:0' });
  assert.equal(gap.reset_required, true);
  assert.equal(gap.reset_cursor, 'p_a:1');
  assert.deepEqual(gap.events, []);
  const recovered = readProjectEvents(p, { cursor: gap.reset_cursor, limit: 1 });
  assert.equal(recovered.events[0].id, 'p_a:2');
  assert.equal(recovered.latest_cursor, 'p_a:1001');
});
