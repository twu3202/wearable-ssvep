// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { MAX_BARS } from '../public/session.mjs';
import { createBridge } from '../server.mjs';

async function bridge(t) {
  const clock = { ms: 10000 };
  const cuts = [], saved = [], cancellations = [];
  const server = createBridge({
    now: () => clock.ms,
    obs: { cancelPending() { cancellations.push(clock.ms); }, async select(id) { cuts.push(id); } },
    save: take => saved.push(take),
  });
  function close() {
    if (!server.listening) return;
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    return closed;
  }
  t.after(close);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/v1/';
  async function request(path, data, status = 200) {
    const res = await fetch(url + path, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    const body = await res.json();
    assert.equal(res.status, status, path + ': ' + JSON.stringify(body));
    return body;
  }
  return { request, clock, cuts, saved, close, cancellations };
}

test('only the initial and accepted drum cuts reach OBS, in host time order', async t => {
  const { request, clock, cuts, saved } = await bridge(t);
  const { run, startMs } = await request('start', { scene: 'drums', input: 'decoder' });
  await request('take', undefined, 400);
  const event = { version: 1, run, seq: 0, atMs: startMs, slot: 'up', confidence: 1 };
  assert.equal((await request('manual', event)).reason, 'wrong-input');
  clock.ms += 100;
  assert.equal((await request('select', event)).id, 'hands');
  clock.ms += 600;
  const release = { ...event, seq: 1, slot: null, atMs: clock.ms };
  assert.equal((await request('select', release)).reason, 'invalid');
  assert.equal((await request('select', { ...event, seq: 2, atMs: clock.ms - 1, slot: 'down' })).reason, 'held');
  assert.equal((await request('select', { ...release, seq: 3, confidence: 0 })).reason, 'released');
  assert.equal((await request('select', { ...event, seq: 4, atMs: ++clock.ms, slot: 'down' })).id, 'kick');
  await request('stop', { run });
  await request('stop', { run });
  const take = await request('take');
  assert.deepEqual(saved, [take]);
  assert.deepEqual(cuts, ['wide', 'hands', 'kick']);
  assert.deepEqual(take.cuts, [
    { id: 'wide', atMs: 0 }, { id: 'hands', atMs: 100 }, { id: 'kick', atMs: 701 },
  ]);
});

test('switching scenes isolates runs, display leases and decoder state from OBS', async t => {
  const { request, clock, cuts, saved } = await bridge(t);
  const first = await request('start', { scene: 'drums', input: 'linked' });
  const display = run => request('display?mode=bench&trial=76b1ec98-80ab-456f-a537-563bf95d15aa&run=' + run);
  await display(first.run);
  const event = { version: 1, run: first.run, seq: 9, slot: 'up', confidence: 1, atMs: clock.ms };
  assert.equal((await request('select', event)).id, 'hands');
  await request('start', { scene: 'ensemble' }, 400);
  await request('stop', { run: first.run });

  const next = await request('start', { scene: 'ensemble', input: 'linked' });
  assert.notEqual(next.run, first.run);
  assert.equal(next.accepted, 0);
  assert.equal(next.link, 'offline');
  clock.ms = next.startMs;
  await request('stop', { run: first.run }, 409);
  assert.equal((await request('select', event)).reason, 'wrong-run');
  const view = await display(first.run);
  assert.deepEqual(view, {
    version: 1, run: next.run, scene: 'ensemble', running: true,
    revision: next.revision, feedback: next.feedback,
  });
  const fresh = { ...event, run: next.run, seq: 0, atMs: clock.ms };
  assert.equal((await request('select', fresh)).reason, 'no-active-display');
  await display(next.run);
  assert.equal((await request('select', fresh)).reason, 'out-of-order');
  assert.equal((await request('select', { ...fresh, seq: 1 })).id, 'kick');
  clock.ms += next.barMs + 1;
  await request('stop', { run: next.run });
  assert.deepEqual(saved.map(take => take.run), [first.run, next.run]);
  assert.deepEqual(saved[1].bars, [['kick'], []]);
  assert.deepEqual(cuts, ['wide', 'hands']);
});

test('auto-stop and bridge shutdown each persist one take', async t => {
  const { request, clock, saved, close, cancellations } = await bridge(t);
  const first = await request('start', { scene: 'ensemble', bpm: 120 });
  clock.ms = first.startMs + MAX_BARS * first.barMs + 100;
  assert.equal((await request('state')).running, false);
  assert.equal(saved[0].bars.length, MAX_BARS);
  const { run } = await request('start', { scene: 'drums' });
  assert.equal((await request('select', { run, slot: 'up' })).reason, 'wrong-input');
  assert.equal((await request('manual', { run, slot: 'right' })).id, 'split');
  await close();
  assert.deepEqual(saved.map(take => take.run), [first.run, run]);
  assert.equal(saved[1].cuts.at(-1).id, 'split');
  assert.equal(cancellations.length, 2);
});

test('invalid settings and non-object bodies leave the bridge idle', async t => {
  const { request, cuts, saved } = await bridge(t);
  for (const data of [null, [], {}, { scene: 'unknown' }, { scene: 'drums', input: 'unknown' },
    { scene: 'ensemble', bpm: 59 }, { scene: 'ensemble', bpm: 180.5 }]) {
    await request('start', data, 400);
  }
  assert.equal((await request('state')).run, 'idle');
  assert.deepEqual(cuts, []);
  assert.deepEqual(saved, []);
});
