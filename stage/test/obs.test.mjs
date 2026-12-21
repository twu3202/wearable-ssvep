// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { connectObs } from '../obs.mjs';

const names = { hands: 'Hands', kick: 'Kick', wide: 'Wide', split: 'Split' };
const password = 'offline-test-only';

function fixture(t, mode) {
  // The test runner isolates this file in its own process.
  process.env.OBS_PASSWORD = password;
  const calls = [];
  const statuses = [];
  const client = new EventEmitter();
  client.studio = true;
  client.scenes = Object.values(names);
  client.connect = async (...args) => { calls.push(['connect', ...args]); };
  client.disconnect = async () => { calls.push(['disconnect']); };
  client.call = async (method, data) => {
    calls.push([method, data]);
    if (method === 'GetSceneList') return { scenes: client.scenes.map(sceneName => ({ sceneName })) };
    if (method === 'GetStudioModeEnabled') return { studioModeEnabled: await client.studio };
    return client.switchScene?.();
  };
  const open = async (mapping = names) => {
    const obs = await connectObs({ client, mode, names: mapping, onStatus: s => statuses.push(s) });
    t.after(() => obs.close());
    return obs;
  };
  return { client, calls, statuses, open };
}

test('default mode checks all scenes, only changes preview, and closes once', async t => {
  const { calls, statuses, open } = fixture(t);
  const mapping = { ...names };
  const obs = await open(mapping);
  mapping.kick = 'Unvalidated';
  await assert.rejects(obs.select('toString'), /Unknown/);
  await obs.select('kick');
  assert.deepEqual(statuses, ['OBS preview ready', 'OBS accepted preview: Kick']);
  await Promise.all([obs.close(), obs.close()]);
  await assert.rejects(obs.select('wide'), /closed/);
  assert.deepEqual(calls, [
    ['connect', 'ws://127.0.0.1:4455', password, { rpcVersion: 1, eventSubscriptions: 0 }],
    ['GetSceneList', undefined], ['GetStudioModeEnabled', undefined],
    ['GetStudioModeEnabled', undefined], ['SetCurrentPreviewScene', { sceneName: 'Kick' }],
    ['disconnect'],
  ]);
});

test('invalid modes, names and missing passwords fail before connecting', async t => {
  const invalid = fixture(t, 'live');
  await assert.rejects(invalid.open(), /mode/);
  assert.deepEqual(invalid.calls, []);
  const { open, calls } = fixture(t);
  await assert.rejects(open({ ...names, split: 'Wide' }), /distinct/);
  await assert.rejects(open({ ...names, hands: '' }), /distinct/);
  delete process.env.OBS_PASSWORD;
  await assert.rejects(open(), /OBS_PASSWORD/);
  assert.deepEqual(calls, []);
});

test('missing scenes abort startup even in program mode', async t => {
  const { client, open, calls } = fixture(t, 'program');
  client.scenes = ['hands', 'Wide'];
  await assert.rejects(open(), /Hands, Kick, Split/);
  assert.deepEqual(calls.map(([method]) => method), ['connect', 'GetSceneList', 'disconnect']);
});

test('authentication failure during startup does not publish the server reason', async t => {
  const { client, open, calls, statuses } = fixture(t);
  client.connect = async () => {
    client.emit('ConnectionClosed', { code: 4009, message: password });
    throw new Error(password);
  };
  await assert.rejects(open(), { message: 'Check OBS_PASSWORD' });
  assert.deepEqual(statuses, ['Check OBS_PASSWORD']);
  assert.deepEqual(calls, [['disconnect']]);
});

test('preview requires Studio Mode both at startup and at selection', async t => {
  const missing = fixture(t);
  missing.client.studio = false;
  await assert.rejects(missing.open(), /Studio Mode/);
  const { client, open, calls } = fixture(t);
  const obs = await open();
  client.studio = false;
  await assert.rejects(obs.select('hands'), /Studio Mode/);
  assert.equal([...calls, ...missing.calls].some(([method]) => method.startsWith('Set')), false);
});

test('explicit program mode serializes writes and retains only the latest queued scene', async t => {
  const { client, open, calls, statuses } = fixture(t, 'program');
  client.studio = false;
  const gate = Promise.withResolvers();
  client.switchScene = () => gate.promise;
  const obs = await open();
  const first = obs.select('hands');
  assert.equal(obs.select('hands'), first);
  const skipped = assert.rejects(obs.select('kick'), { name: 'AbortError' });
  const last = obs.select('split');
  assert.equal(obs.select('split'), last);
  await skipped;
  assert.deepEqual(statuses, ['OBS program ready']);
  assert.equal(calls.length, 3);
  gate.resolve();
  await Promise.all([first, last]);
  assert.deepEqual(calls.slice(2), [
    ['SetCurrentProgramScene', { sceneName: 'Hands' }],
    ['SetCurrentProgramScene', { sceneName: 'Split' }],
  ]);
});

test('selecting the active scene again cancels a different queued scene', async t => {
  const { open, calls } = fixture(t, 'program');
  const obs = await open();
  const first = obs.select('wide');
  const dropped = assert.rejects(obs.select('kick'), { name: 'AbortError' });
  assert.equal(obs.select('wide'), first);
  await Promise.all([first, dropped]);
  assert.deepEqual(calls.slice(2), [['SetCurrentProgramScene', { sceneName: 'Wide' }]]);
});

test('ending a take drops queued Hands while the sent Wide completes only once', async t => {
  const { client, open, calls } = fixture(t, 'program');
  const gate = Promise.withResolvers();
  client.switchScene = () => gate.promise;
  const obs = await open();
  const wide = obs.select('wide');
  const hands = assert.rejects(obs.select('hands'), { name: 'AbortError' });
  assert.equal(obs.cancelPending(), undefined);
  obs.cancelPending();
  await hands;
  gate.resolve();
  await wide;
  assert.deepEqual(calls.slice(2), [['SetCurrentProgramScene', { sceneName: 'Wide' }]]);
  await obs.select('kick');
  assert.deepEqual(calls.at(-1), ['SetCurrentProgramScene', { sceneName: 'Kick' }]);
});

test('cancelling during a Studio Mode check drops both unsent previews', async t => {
  const { client, open, calls, statuses } = fixture(t);
  const obs = await open();
  const check = Promise.withResolvers();
  client.studio = check.promise;
  const wide = assert.rejects(obs.select('wide'), { name: 'AbortError' });
  const hands = assert.rejects(obs.select('hands'), { name: 'AbortError' });
  obs.cancelPending();
  await Promise.all([wide, hands]);
  check.resolve(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.some(([method]) => method.startsWith('Set')), false);
  assert.deepEqual(statuses, ['OBS preview ready']);
});

test('the next take can select the same preview before the old check resolves', async t => {
  const { client, open, calls } = fixture(t);
  const obs = await open();
  const check = Promise.withResolvers();
  client.studio = check.promise;
  const previous = assert.rejects(obs.select('wide'), { name: 'AbortError' });
  obs.cancelPending();
  const next = obs.select('wide');
  check.resolve(true);
  await Promise.all([previous, next]);
  assert.deepEqual(calls.slice(3), [
    ['GetStudioModeEnabled', undefined], ['GetStudioModeEnabled', undefined],
    ['SetCurrentPreviewScene', { sceneName: 'Wide' }],
  ]);
});

for (const event of ['ConnectionClosed', 'ConnectionError', 'close']) {
  test(`${event} rejects in-flight and queued writes and ignores late acknowledgements`, async t => {
    const { client, open, calls, statuses } = fixture(t, 'program');
    const gate = Promise.withResolvers();
    client.switchScene = () => gate.promise;
    const obs = await open();
    const reason = event === 'close' ? /closed/ : /disconnected/;
    const inFlight = assert.rejects(obs.select('wide'), reason);
    const queued = assert.rejects(obs.select('split'), reason);
    if (event === 'close') await obs.close();
    else client.emit(event, new Error(password));
    await Promise.all([inFlight, queued]);
    gate.resolve();
    await assert.rejects(obs.select('kick'), reason);
    await obs.close();
    assert.equal(client.listenerCount('ConnectionClosed'), 0);
    assert.equal(client.listenerCount('ConnectionError'), 0);
    assert.equal(statuses.some(s => s.includes('accepted') || s.includes(password)), false);
    assert.deepEqual(calls.slice(2), [['SetCurrentProgramScene', { sceneName: 'Wide' }], ['disconnect']]);
  });
}

test('a rejected write reports no success, hides client details and stops further writes', async t => {
  const { client, open, statuses } = fixture(t);
  client.switchScene = () => { throw new Error(password); };
  const obs = await open();
  await assert.rejects(obs.select('hands'), { message: 'OBS SetCurrentPreviewScene failed' });
  await assert.rejects(obs.select('kick'), /failed/);
  assert.deepEqual(statuses, ['OBS preview ready', 'OBS SetCurrentPreviewScene failed']);
});

test('connection and teardown timeouts are bounded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, open, statuses } = fixture(t);
  client.connect = client.disconnect = () => new Promise(() => {});
  const failed = assert.rejects(open(), /connection timed out/);
  t.mock.timers.tick(5000);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1000);
  await failed;
  assert.deepEqual(statuses, ['OBS connection timed out', 'OBS disconnect timed out']);
});

test('a timed-out program request is never retried or followed by a queued cut', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, open, calls } = fixture(t, 'program');
  client.switchScene = () => new Promise(() => {});
  const obs = await open();
  const failed = assert.rejects(obs.select('hands'), /timed out/);
  const pending = assert.rejects(obs.select('kick'), /timed out/);
  t.mock.timers.tick(2500);
  await Promise.all([failed, pending]);
  assert.deepEqual(calls.slice(2), [['SetCurrentProgramScene', { sceneName: 'Hands' }], ['disconnect']]);
});
