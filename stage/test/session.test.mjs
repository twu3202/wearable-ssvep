// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LEAD_MS, LINK_MS, MAX_AGE_MS, MAX_BARS, Session } from '../public/session.mjs';

const config = JSON.parse(readFileSync(new URL('../public/scenes.json', import.meta.url), 'utf8'));

const trial = 'cf0aea22-fc49-4a19-aabc-f009cc9a7769';

function decoder(input = 'decoder') {
  const session = new Session(config);
  session.start({ scene: 'drums', input }, 'a', 0);
  let seq = 0;
  const send = (atMs, slot, overrides = {}) => session.select({
    version: 1, run: 'a', seq: seq++, atMs, slot, confidence: slot === null ? 0 : 0.8, ...overrides,
  }, atMs);
  return { session, send };
}

test('no command leaves the initial camera and counters alone', () => {
  const { session, send } = decoder();
  const { revision } = session.snapshot(0);
  for (let t = 0; t < 5000; t += 100) {
    assert.deepEqual(send(t, null), { accepted: false, reason: 'released' });
  }
  assert.equal(session.snapshot(5000).revision, revision);
  session.finish(5000);
  const take = session.take(6000);
  assert.deepEqual(take.cuts, [{ id: 'wide', atMs: 0 }]);
  assert.equal(take.accepted, 0);
  assert.equal(take.rejected, 0);
});

test('decoder requires release even when the slot changes, and preserves the cooldown', () => {
  const { send } = decoder();
  assert.equal(send(0, 'up', { confidence: 0.799 }).reason, 'low-confidence');
  assert.equal(send(1, 'up').id, 'hands');
  assert.equal(send(600, 'down').reason, 'held');
  assert.equal(send(601, null).reason, 'released');
  assert.equal(send(602, 'down').id, 'kick');
  assert.equal(send(603, null).reason, 'released');
  assert.equal(send(1101, 'right').reason, 'cooldown');
  assert.equal(send(1102, 'right').id, 'split');
});

test('invalid, old, duplicate and cross-run events cannot release a held selection', () => {
  const { send } = decoder();
  assert.equal(send(0, 'up').accepted, true);
  for (const bad of [
    { slot: undefined }, { slot: 'null' }, { slot: 0 }, { version: 2 }, { seq: -1 },
    { seq: 0.5 }, { seq: Number.MAX_SAFE_INTEGER + 1 }, { atMs: null },
    { confidence: null }, { confidence: NaN }, { confidence: -1 }, { confidence: 1.1 },
    { confidence: 0.01 }, { confidence: 1 },
  ]) assert.equal(send(500, null, bad).reason, 'invalid');
  assert.equal(send(600, null, { run: 'other' }).reason, 'wrong-run');
  assert.equal(send(700, null, { seq: 0 }).reason, 'out-of-order');
  assert.equal(send(800, null, { atMs: 901 }).reason, 'stale');
  assert.equal(send(MAX_AGE_MS + 1, null, { atMs: 0 }).reason, 'stale');
  assert.equal(send(1500, 'down').reason, 'held');
  assert.equal(send(1600, null, { atMs: 1600 - MAX_AGE_MS }).reason, 'old-window');
  assert.equal(send(1601, null).reason, 'released');
  assert.equal(send(1700, 'down').id, 'kick');
});

test('linked decisions require a current bench lease covering the sample time', () => {
  const { session, send } = decoder('linked');
  session.display(0, 'other', 'bench');
  assert.equal(session.snapshot(0).link, 'offline');
  session.display(10, 'a', 'preview');
  assert.equal(send(20, 'up').reason, 'no-active-display');
  session.display(30, 'a', 'bench', trial);
  assert.equal(send(40, 'up', { atMs: 29 }).reason, 'no-active-display');
  session.display(100, 'a', 'bench', trial);
  assert.equal(send(101, 'up', { atMs: 90 }).id, 'hands');
  const end = 100 + LINK_MS;
  assert.equal(session.snapshot(end).link, 'bench');
  assert.equal(session.snapshot(end + 1).link, 'offline');
  assert.equal(send(end + 2, null).reason, 'no-active-display');
  session.display(end + 3, 'a', 'bench', trial);
  assert.equal(send(end + 4, null, { atMs: end + 2 }).reason, 'no-active-display');
  assert.equal(send(end + 5, 'down').reason, 'held');
  assert.equal(send(end + 6, null).reason, 'released');
  session.display(end + 7, 'a', 'preview');
  assert.equal(send(end + 8, 'down').reason, 'no-active-display');
});

test('manual cuts preserve host order, including ties and the final millisecond', () => {
  const session = new Session(config);
  assert.throws(() => session.take(0));
  session.start({ scene: 'drums' }, 'a', 100);
  assert.throws(() => session.take(100));
  const tap = (t, slot) => session.select({ run: 'a', slot }, t, true);
  assert.equal(tap(100, null).reason, 'invalid');
  assert.equal(tap(100, 'left').reason, 'unchanged');
  assert.equal(tap(100, 'up').id, 'hands');
  assert.equal(tap(150, 'down').id, 'kick');
  assert.equal(tap(150, 'right').id, 'split');
  assert.equal(tap(300, 'left').id, 'wide');
  session.finish(300);
  assert.equal(tap(400, 'up').reason, 'stopped');
  const take = session.take(1000);
  assert.deepEqual(take.cuts, [
    { id: 'wide', atMs: 0 }, { id: 'hands', atMs: 0 }, { id: 'kick', atMs: 50 },
    { id: 'split', atMs: 50 }, { id: 'wide', atMs: 200 },
  ]);
  assert.ok(take.durationMs > 200);
});

function ensemble() {
  const session = new Session(config);
  session.start({ scene: 'ensemble', bpm: 120 }, 'b', 0);
  const tap = (t, slot) => session.select({ run: 'b', slot }, t, true);
  const { startMs, barMs } = session.snapshot(0);
  assert.equal(barMs, 2000);
  return { session, tap, startMs, barMs };
}

test('one booking per bar, undo cancels a booking or restores a committed layer', () => {
  const { session, tap, startMs, barMs } = ensemble();
  const lock = startMs + barMs - LEAD_MS;
  assert.equal(tap(startMs, 'down').reason, 'nothing-to-undo');
  assert.equal(tap(startMs + 10, 'right').id, 'keys');
  assert.equal(tap(startMs + 20, 'left').reason, 'bar-booked');
  assert.equal(tap(startMs + 30, 'down').id, 'undo');
  assert.equal(session.snapshot(startMs + 40).pending, null);
  assert.equal(tap(lock - 1, 'left').id, 'bass');
  assert.equal(session.snapshot(lock - 1).pendingBar, 1);
  assert.equal(tap(lock, 'down').id, 'undo');
  const state = session.snapshot(lock);
  assert.equal(state.pendingBar, 2);
  assert.deepEqual(state.audio, [
    { bar: 0, atMs: startMs, layers: ['kick'] },
    { bar: 1, atMs: startMs + barMs, layers: ['kick', 'bass'] },
  ]);
  assert.equal(tap(lock + barMs, 'down').reason, 'nothing-to-undo');
  session.finish(startMs + 2 * barMs + 1);
  assert.deepEqual(session.take(9000).bars, [['kick'], ['kick', 'bass'], ['kick']]);
});

test('export excludes a locked bar that never started', () => {
  const { session, tap, startMs, barMs } = ensemble();
  tap(startMs, 'up');
  assert.deepEqual(session.snapshot(startMs + barMs - 1).audio.at(-1).layers, []);
  session.finish(startMs + barMs);
  assert.deepEqual(session.take(9000).bars, [['kick']]);
});

test('finish catches up with elapsed bars after a gap in ticks', () => {
  const { session, tap, startMs, barMs } = ensemble();
  tap(startMs, 'left');
  const end = startMs + 2 * barMs + 1;
  session.finish(end);
  assert.deepEqual(session.take(end).bars, [['kick'], ['kick', 'bass'], ['kick', 'bass']]);
});

test('the last bar rejects new bookings and the take ends automatically', () => {
  const { session, tap, startMs, barMs } = ensemble();
  const end = startMs + MAX_BARS * barMs;
  assert.equal(tap(end - barMs, 'up').reason, 'last-bar');
  assert.equal(session.snapshot(end - 1).running, true);
  assert.equal(session.snapshot(end).running, false);
  const take = session.take(end + barMs);
  assert.equal(take.bars.length, MAX_BARS);
  assert.equal(take.durationMs, MAX_BARS * barMs);
});

test('increasing sequence numbers cannot replay an old rest or selection', () => {
  const { send } = decoder();
  assert.equal(send(500, 'up').id, 'hands');
  assert.equal(send(850, null, { atMs: 200 }).reason, 'old-window');
  assert.equal(send(851, null, { atMs: 500 }).reason, 'old-window');
  assert.equal(send(1050, 'down', { atMs: 400 }).reason, 'old-window');
  assert.equal(send(1060, 'down').reason, 'held');
  assert.equal(send(1061, null).reason, 'released');
  assert.equal(send(1062, 'down').id, 'kick');
});

test('a new display trial closes a gap shorter than one heartbeat', () => {
  const { session, send } = decoder('linked');
  session.display(100, 'a', 'bench');
  assert.equal(send(110, 'up').reason, 'no-active-display');
  session.display(400, 'a', 'bench', trial);
  session.display(800, 'a', 'bench', '524ccccf-00e3-4011-8bff-e2e2574f3ad3');
  assert.equal(send(850, 'up', { atMs: 550 }).reason, 'no-active-display');
  assert.equal(send(851, 'up').id, 'hands');
});
