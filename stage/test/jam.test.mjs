// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { Jam, demoCues } from '../public/jam.mjs';
import { renderLiveWav } from '../public/live-sound.mjs';

const startMs = 1700000000000;
const make = options => new Jam({ run: 'a', startMs, bpm: 120, ...options });
const manual = (jam, slot, ms) => jam.choice({ run: 'a', slot }, startMs + ms, true);
const tick = (jam, seconds) => jam.tick(seconds);

function measure(t, times, rate, omissions) {
  const jam = make({ bpm: 100 });
  const pcm = Float32Array.from({ length: Math.ceil((times.at(-1) + 0.1) * rate) },
    (_, i) => 0.002 * Math.sin(2 * Math.PI * 313 * i / rate));
  times.forEach((at, i) => {
    if (omissions.includes(i)) return;
    const start = Math.round(at * rate);
    for (let j = 0; j < 0.1 * rate; j++) {
      const x = j / rate;
      pcm[start + j] += (i % 2 ? 0.3 : 0.6) * Math.sin(2 * Math.PI * 130 * x) * Math.exp(-40 * x);
    }
  });

  // Feed only complete audio blocks available at this scheduler callback.
  // Compare by beat number so a missing beat cannot shift the reference.
  let cursor = 0;
  const target = times.slice(4);
  const errors = [];
  const beats = new Set();
  for (let ms = 0; ms / 1000 < times.at(-1) + 0.1; ms += 20) {
    const now = ms / 1000;
    while (cursor + 128 <= now * rate) {
      jam.pulse.push(pcm.subarray(cursor, cursor + 128), rate, cursor / rate);
      cursor += 128;
    }
    const event = tick(jam, now);
    if (!event) continue;
    assert.ok(event.at > now && target[event.beat] > now);
    assert.ok(!beats.has(event.beat));
    beats.add(event.beat);
    errors.push(Math.abs(event.at - target[event.beat]) * 1000);
  }
  errors.sort((a, b) => a - b);
  const p95 = errors[Math.ceil(errors.length * 0.95) - 1];
  const max = errors.at(-1);
  const missed = target.length - beats.size;
  t.diagnostic(`${rate} Hz, ${omissions.length} omitted cues, ${missed}/${target.length} missed beats, ` +
    `absolute error p95 ${p95?.toFixed(1)} ms, max ${max?.toFixed(1)} ms`);
  assert.equal(missed, 0);
  assert.equal(jam.skipped, 0);
  assert.ok(p95 < 35 && max < 45);
}

test('scheduled beats follow accelerating and slowing PCM with a four-beat count-in', t => {
  measure(t, demoCues(), 48000, []);
  const ramp = [0.173];
  for (let i = 0; i < 64; i++) {
    const bpm = 92 + Math.min(i, 64 - i);
    ramp.push(ramp.at(-1) + 60 / bpm + 0.003 * Math.sin(2.7 * i));
  }
  for (const rate of [44100, 48000]) measure(t, ramp, rate, [19, 41]);
});

function countIn(jam, from = 0) {
  for (let i = 0; i < 4; i++) {
    const now = from + i / 2;
    jam.pulse.tap(now);
    assert.equal(tick(jam, now), undefined);
    assert.equal(jam.snapshot(now).count, i + 1);
    assert.equal(jam.snapshot(now).state, 'wait');
  }
}

test('loss of lock cancels a booking and requires a new count-in before the next bar', () => {
  const jam = make();
  countIn(jam);
  assert.equal(tick(jam, 1.94).at, 2);
  assert.equal(jam.snapshot(1.95).state, 'wait');
  assert.equal(jam.snapshot(2).state, 'live');
  assert.equal(manual(jam, 'up', 2010).accepted, true);
  assert.equal(tick(jam, 2.94), undefined);
  assert.equal(jam.snapshot(3).state, 'wait');
  assert.equal(jam.snapshot(3).pending, null);
  countIn(jam, 4);
  const next = tick(jam, 5.94);
  assert.equal(next.at, 6);
  assert.equal(next.beat, 4);
  assert.deepEqual(next.layers, ['bass', 'keys']);
  assert.equal(jam.snapshot(6).bar, 2);

  // The WAV starts on the first output beat. Keep the four-second gap
  // between downbeats rather than stitching the two bars together.
  const wav = renderLiveWav(jam.events, 8000);
  const second = 44 + 4 * 8000 * 2;
  assert.ok(wav.subarray(44, 44 + 16000).some(Boolean));
  assert.ok(!wav.subarray(44 + 16000, second).some(Boolean));
  assert.ok(wav.subarray(second).some(Boolean));
});

test('a booking cannot cross a loss of lock hidden by suspended callbacks', () => {
  const jam = make();
  countIn(jam);
  tick(jam, 1.94);
  assert.equal(manual(jam, 'up', 2010).accepted, true);
  // The audio thread kept collecting input while the scheduler was asleep.
  for (const at of [4, 4.5, 5, 5.5]) jam.pulse.tap(at);
  assert.deepEqual(tick(jam, 5.94).layers, ['bass', 'keys']);
});

test('timing compensation shifts the output without moving the input grid', () => {
  for (const offsetMs of [-150, 0, 150]) {
    const jam = make({ offsetMs });
    countIn(jam);
    const at = 2 + offsetMs / 1000;
    const event = tick(jam, at - 0.06);
    assert.equal(event.at, at);
    assert.equal(event.period, 0.5);
    assert.equal(jam.snapshot(at).state, 'live');
    assert.equal(jam.pulse.state(2).lastBeat, 2);
  }
  for (const offsetMs of [151, -151, NaN]) assert.throws(() => make({ offsetMs }), RangeError);
});

test('the previous bar stays inactive until the delayed restart actually sounds', () => {
  const jam = make({ offsetMs: 150 });
  countIn(jam);
  assert.equal(tick(jam, 2.09).at, 2.15);
  tick(jam, 3);
  countIn(jam, 4);
  assert.equal(tick(jam, 6.09).at, 6.15);
  assert.equal(jam.snapshot(6.1).state, 'wait');
  assert.equal(jam.snapshot(6.15).state, 'live');
  assert.equal(jam.snapshot(6.15).beat, 4);
});

test('late callbacks skip expired beats without a burst or duplicate', () => {
  const jam = make();
  countIn(jam);
  assert.equal(tick(jam, 1.94).beat, 0);
  for (const at of [2, 2.5, 3]) jam.pulse.tap(at);
  assert.equal(tick(jam, 3.3), undefined);
  assert.equal(jam.skipped, 2);
  assert.equal(tick(jam, 3.44).beat, 3);
  assert.equal(tick(jam, 3.45), undefined);
  assert.deepEqual(jam.events.map(e => e.at), [2, 3.5]);
  jam.stop(3.46);
  assert.deepEqual(jam.events.map(e => e.at), [2]);
  assert.equal(jam.snapshot(3.5).state, 'end');
  assert.equal(manual(jam, 'up', 3500).reason, 'stopped');
  assert.equal(tick(jam, 4), undefined);
});

test('the last scheduled beat can finish before automatic stop', () => {
  const jam = make();
  for (let ms = 0; ms <= 129500; ms += 20) {
    if (ms % 500 === 0) jam.pulse.tap(ms / 1000);
    tick(jam, ms / 1000);
  }
  assert.equal(jam.running, true);
  assert.equal(jam.events.at(-1).beat, 255);
  assert.equal(manual(jam, 'up', 129600).reason, 'last-bar');
  assert.equal(jam.snapshot(129.6).pending, null);
  tick(jam, 130.1);
  assert.equal(jam.running, false);
  assert.equal(jam.events.length, 256);
});

test('SSVEP decisions require a current run, fresh rest and separate manual mode', () => {
  const jam = make({ decoder: true });
  const send = (seq, ms, slot, more = {}) => jam.choice({
    version: 1, run: 'a', seq, atMs: startMs + ms, slot, confidence: slot === null ? 0 : 0.9, ...more,
  }, startMs + ms);
  assert.equal(manual(jam, 'left', 0).reason, 'wrong-input');
  assert.equal(send(0, 100, 'up', { run: 'other' }).reason, 'wrong-run');
  assert.equal(send(0, 200, 'up').id, 'kick');
  assert.equal(send(1, 250, null, { confidence: 0.9 }).reason, 'invalid');
  assert.equal(send(2, 300, null, { atMs: startMs + 199 }).reason, 'old-window');
  assert.equal(send(3, 800, 'down').reason, 'held');
  assert.equal(send(4, 900, null).reason, 'released');
  assert.equal(send(4, 910, 'down').reason, 'out-of-order');
  assert.equal(send(5, 920, 'down').id, 'undo');
  assert.equal(send(6, 1100, null).reason, 'released');
  assert.equal(send(7, 1500, 'right', { atMs: startMs + 10 }).reason, 'stale');
  assert.equal(send(8, 1600, 'right').id, 'keys');
  assert.equal(tick(jam, 1.94), undefined);
  countIn(jam, 2);
  assert.deepEqual(tick(jam, 3.94).layers, ['bass']);
  assert.equal(make().choice({ run: 'a', slot: 'up' }, startMs).reason, 'wrong-input');
});

test('manual layer choices and undo follow the next bar and replay deterministically', () => {
  const jam = make();
  for (let ms = 0; ms <= 6000; ms += 20) {
    if (ms % 500 === 0) jam.pulse.tap(ms / 1000);
    if (ms === 0) assert.equal(manual(jam, 'down', ms).reason, 'nothing-to-undo');
    if (ms === 20) assert.equal(manual(jam, 'left', ms).id, 'bass');
    if (ms === 40) assert.equal(manual(jam, 'right', ms).reason, 'bar-booked');
    if (ms === 1960) assert.equal(manual(jam, 'up', ms).id, 'kick');
    if (ms === 3960) assert.equal(manual(jam, 'down', ms).id, 'undo');
    tick(jam, ms / 1000);
  }
  jam.stop(6);
  const events = jam.events;
  assert.equal(events.length, 9);
  assert.deepEqual(events.map(e => e.layers), [
    ...Array(4).fill(['keys']), ...Array(4).fill(['kick', 'keys']), ['keys'],
  ]);
  const wav = renderLiveWav(events, 8000);
  assert.deepEqual(wav, renderLiveWav(JSON.parse(JSON.stringify(events)), 8000));
});

test('three isolated hits do not start the backing', () => {
  const jam = make();
  for (const t of [0, .5, 1]) jam.pulse.tap(t);
  assert.equal(tick(jam, 1.94), undefined);
  assert.equal(jam.events.length, 0);
});

test('late input cannot revive the previous grid after loss of lock', () => {
  const jam = make({bpm:150});
  for (let ms = 0; ms < 13032; ms += 18) {
    if (ms < 12018 && ms % 400 < 18) jam.pulse.level(.4, Math.floor(ms / 400) * .4);
    tick(jam, ms / 1000);
  }
  assert.equal(jam.lost, true);
  const before = jam.events.at(-1).beat;
  jam.pulse.level(.4, 12.8);
  assert.equal(tick(jam, 13.032), undefined);
  assert.equal(jam.skipped, 0);
  for (const t of [13.2, 13.6, 14]) jam.pulse.level(.4, t);
  const resumed = tick(jam, 14.335);
  assert.equal(resumed.beat, Math.ceil((before + 1) / 4) * 4);
});

test('clear count-in then equally strong eighth notes do not double a tempo ramp', () => {
  const cues = demoCues();
  const jam = make({bpm:100});
  const frames = new Float32Array(Math.ceil((cues.at(-1)+0.12)*200));
  cues.forEach((t,i) => {
    frames[Math.round(t*200)] = 0.5;
    if (i >= 4 && i + 1 < cues.length) frames[Math.round((t+cues[i+1])*100)] = 0.5;
  });
  frames.forEach((v,i) => {
    jam.pulse.level(v,i/200);
    if (i % 4 === 3) tick(jam,(i+1)/200);
  });
  assert.equal(jam.events.length,32);
  for (const e of jam.events) assert.ok(Math.abs(e.at-cues[4+e.beat]) < 0.05);
});
