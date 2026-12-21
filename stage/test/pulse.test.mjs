// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { Pulse } from '../public/pulse.mjs';

test('three observations lock, projection spans a missed beat, silence needs fresh evidence', () => {
  const p = new Pulse();
  assert.equal(p.state(0).lastOnset, null);
  assert.equal(p.state(0).epoch, 0);
  for (const time of [0, 0.6]) {
    assert.ok(p.tap(time));
    assert.equal(p.state(time).locked, false);
  }
  assert.ok(p.tap(1.2));
  const locked = p.state(1.2);
  assert.ok(locked.locked);
  assert.equal(locked.epoch, 1);
  for (const early of [0.8, 1.2, 1.3, 1.5]) assert.equal(p.tap(early), false);
  const gap = p.state(2.1);
  assert.equal(gap.lastOnset, 1.2);
  assert.ok(gap.locked && gap.confidence < locked.confidence);
  assert.equal(gap.beatIndex, 3);
  assert.ok(Math.abs(gap.nextBeat - 2.4) < 1e-9);
  assert.ok(p.tap(2.4));
  assert.equal(p.state(2.41).beatIndex, 4);
  assert.equal(p.state(4).locked, false);
  assert.equal(p.state(4).epoch, 1);
  assert.equal(p.state(4).confidence, 0);
  for (const time of [4, 4.5, 5]) assert.ok(p.tap(time));
  assert.equal(p.state(5).beatIndex, 2);
  assert.equal(p.state(5).epoch, 2);
  assert.equal(p.state(5).bpm, 120);
  for (const now of [5, 5.1, 5.5, 6.5, 102]) {
    const s = p.state(now);
    assert.ok(s.lastBeat <= now && s.nextBeat > now);
  }
});

test('tempo hint resolves octave ties, even before lock', () => {
  for (const [bpm, interval] of [[75, 0.4], [150, 0.8]]) {
    const p = new Pulse({ bpm });
    for (let i = 0; i <= 10; i++) p.tap(i * interval);
    const s = p.state(10 * interval + 0.08);
    assert.ok(s.locked);
    assert.ok(Math.abs(s.bpm - bpm) < 1e-8);
  }
});

// Synthetic close-mic cues, with reproducible background noise.
function track(times, rate, extras = false) {
  let seed = 295;
  const noise = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648);
  const pcm = Float32Array.from({ length: Math.ceil((times.at(-1) + 3) * rate) }, () => noise() * 0.004);
  function hit(time, gain, frequency) {
    const start = Math.round(time * rate);
    for (let i = 0; i < rate * 0.15; i++) {
      const t = i / rate;
      const tone = frequency ? Math.sin(2 * Math.PI * frequency * t) : noise();
      pcm[start + i] += gain * tone * Math.exp(-35 * t);
    }
  }
  times.forEach((time, i) => {
    if (extras && (i === 10 || i === 25)) return;
    const gain = extras && i % 4 === 3 ? 0.08 : 0.6;
    hit(time, gain, i % 2 ? 0 : 73);
    if (extras) {
      hit(time + 0.093, gain * 0.4, 73);
      if (i + 1 < times.length) hit((time + times[i + 1]) / 2, 0.09, 0);
    }
  });
  return pcm;
}

function stream(p, pcm, rate, block, origin = 0) {
  let cursor = 0;
  return until => {
    const end = Math.min(pcm.length, Math.floor(until * rate));
    while (cursor < end) {
      const next = Math.min(cursor + block, end);
      p.push(pcm.subarray(cursor, next), rate, origin + cursor / rate);
      cursor = next;
    }
    return p.state(origin + cursor / rate);
  };
}

test('same audio clock across block boundaries, rates and tempo limits', () => {
  for (const [bpm, rate] of [[60, 8000], [71, 16000], [137, 44100], [180, 48000]]) {
    const times = Array.from({ length: 12 }, (_, i) => 0.18 + i * 60 / bpm);
    const pcm = track(times, rate, bpm === 71);
    const follow = block => stream(new Pulse(), pcm, rate, block, 23)(times.at(-1) + 0.1);
    const a = follow(128), b = follow(2017);
    assert.ok(a.locked && b.locked);
    assert.equal(a.beatIndex, times.length - 1);
    assert.ok(Math.abs(a.bpm - bpm) < 1);
    assert.ok(Math.abs(a.lastOnset - 23 - times.at(-1)) < 0.006);
    assert.ok(Math.abs(a.nextBeat - b.nextBeat) < 1e-9);
  }
});

test('5 ms RMS and raw PCM produce the same grid through silence and restart', () => {
  const rate = 48000;
  const pcm = track([0.1, 0.7, 1.3, 1.9, 4.0, 4.5, 5.0, 5.5], rate, true);
  const raw = stream(new Pulse(), pcm, rate, 128);
  const meter = new Pulse();
  let accepted = 0;
  for (let i = 0; i + 240 <= pcm.length; i += 240) {
    let sum = 0;
    for (let j = i; j < i + 240; j++) sum += pcm[j] ** 2;
    if (meter.level(Math.sqrt(sum / 240), i / rate)) accepted++;
    if (i % rate === 0) {
      const time = (i + 240) / rate;
      const a = meter.state(time), b = raw(time);
      assert.equal(a.epoch, b.epoch);
      assert.equal(a.locked, b.locked);
      assert.ok(Math.abs(a.nextBeat - b.nextBeat) < 1e-8);
    }
  }
  assert.equal(accepted, 8);
  assert.equal(meter.state(9).epoch, 2);
  assert.equal(meter.level(1, 3), false);
});

test('causal one-beat forecasts through a tempo ramp, jitter, echoes and two omissions', t => {
  const rate = 48000;
  const times = [0.173];
  for (let i = 0; i < 48; i++) {
    const tempo = 92 + 1.5 * Math.min(i, 48 - i);
    times.push(times.at(-1) + 60 / tempo + 0.005 * Math.sin(2.7 * i));
  }
  const pcm = track(times, rate, true);
  const feed = stream(new Pulse(), pcm, rate, 128);
  const errors = [];
  let maxTempoError = 0;
  for (let i = 2; i < times.length - 1; i++) {
    // Only the first 80 ms of this beat are available to the predictor.
    const s = feed(times[i] + 0.08);
    assert.ok(s.locked, `lost at beat ${i}`);
    assert.equal(s.beatIndex, i);
    errors.push(1000 * Math.abs(s.nextBeat - times[i + 1]));
    const tempo = 92 + 1.5 * Math.min(i, 48 - i);
    maxTempoError = Math.max(maxTempoError, Math.abs(s.bpm - tempo));
  }
  errors.sort((a, b) => a - b);
  const p95 = errors[Math.ceil(errors.length * 0.95) - 1];
  t.diagnostic(`${errors.length} predictions, p95 ${p95.toFixed(1)} ms, max ${errors.at(-1).toFixed(1)} ms, max tempo error ${maxTempoError.toFixed(1)} BPM`);
  assert.ok(p95 < 40 && errors.at(-1) < 55 && maxTempoError < 6);
  const silent = feed(times.at(-1) + 3);
  assert.equal(silent.locked, false);
  assert.ok(Math.abs(silent.lastOnset - times.at(-1)) < 0.006);
});

test('silence and a sustained note never acquire lock', () => {
  const rate = 16000;
  const pcm = Float32Array.from({ length: rate * 6 }, (_, i) =>
    i < rate ? 0 : 0.2 * Math.sin(2 * Math.PI * 110 * i / rate));
  const feed = stream(new Pulse(), pcm, rate, 113);
  for (let i = 1; i <= 60; i++) assert.equal(feed(i / 10).locked, false);
});

test('invalid tempo and clock inputs cannot contaminate the estimate', () => {
  for (const bpm of [NaN, 59, 181]) assert.throws(() => new Pulse({ bpm }), RangeError);
  const p = new Pulse();
  assert.throws(() => p.tap(Infinity), RangeError);
  assert.throws(() => p.state(NaN), RangeError);
  assert.throws(() => p.level(-1, 0), RangeError);
  assert.throws(() => p.level(NaN, 0), RangeError);
  assert.throws(() => p.push([], 44100, 0), TypeError);
  assert.throws(() => p.push(new Float32Array(128), 0, 0), RangeError);
  assert.equal(p.state(1).confidence, 0);
});
