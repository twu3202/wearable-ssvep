// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlayer, renderBar, renderWav } from '../public/band.mjs';

const band = ['kick', 'bass', 'keys'];
const options = { bar: 0, bpm: 100, layers: band, sampleRate: 44100 };

test('all eight layer combinations are additive and have quiet boundaries', () => {
  const render = layers => renderBar({ ...options, layers, sampleRate: 16000 });
  const solos = band.map(id => render([id]));
  for (const solo of solos) {
    assert.ok(solo.some(sample => Math.abs(sample) > 0.1));
    assert.ok(solo.some(sample => sample < -0.1));
  }
  for (let mask = 0; mask < 8; mask++) {
    const layers = band.filter((_, i) => mask & (1 << i));
    const pcm = render(layers);
    assert.ok(pcm instanceof Float32Array);
    assert.equal(pcm.length, 38400);
    assert.equal(pcm[0], 0);
    assert.equal(pcm.at(-1), 0);
    for (let i = 0; i < pcm.length; i++) {
      const sum = (mask & 1 ? solos[0][i] : 0) + (mask & 2 ? solos[1][i] : 0)
        + (mask & 4 ? solos[2][i] : 0);
      assert.ok(Math.abs(pcm[i] - sum) < 1e-6);
    }
  }
  assert.ok(render([]).every(x => x === 0));
  assert.deepEqual(render(['bass', 'kick', 'kick', 'keys']), render(band));
});

test('four distinct bars repeat exactly, including percussion', () => {
  const phrase = Array.from({ length: 4 }, (_, bar) => renderBar({ ...options, bar }));
  phrase.forEach((pcm, bar) => {
    assert.deepEqual(renderBar({ ...options, bar: bar + 4 }), pcm);
    for (let i = 0; i < bar; i++) assert.notDeepEqual(phrase[i], pcm);
  });
});

test('render time, bar duration and headroom at different tempos and sample rates', t => {
  let peak = 0;
  const start = performance.now();
  const settings = [[60, 8000], [100, 44100], [137, 48000], [180, 96000]];
  for (const [bpm, sampleRate] of settings) {
    for (let bar = 0; bar < 4; bar++) {
      const pcm = renderBar({ bar, bpm, sampleRate, layers: band });
      assert.equal(pcm.length, Math.round(sampleRate * 240 / bpm));
      for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
    }
  }
  const elapsed = performance.now() - start;
  t.diagnostic(`16 mixed bars including peak scan: ${elapsed.toFixed(1)} ms, peak ${peak.toFixed(3)}`);
  assert.ok(peak > 0.3 && peak < 0.95);
  // Allow substantial contention on CI while guarding against gross regressions.
  assert.ok(elapsed < 4000);
});

test('RIFF PCM16 contains the scheduled audio, silence and repeated bars', () => {
  const bars = [['kick'], ['kick', 'bass'], [], band, ['kick']];
  const bpm = 133;
  const rate = 16000;
  const frames = Math.round(rate * 240 / bpm);
  const wav = renderWav(bars, bpm, rate);
  assert.ok(wav instanceof Uint8Array);
  assert.equal(wav.length, 44 + 2 * frames * bars.length);
  const data = new DataView(wav.buffer);
  const tag = i => String.fromCharCode(...wav.slice(i, i + 4));
  assert.equal(tag(0), 'RIFF');
  assert.equal(data.getUint32(4, true), wav.length - 8);
  assert.equal(tag(8), 'WAVE');
  assert.equal(tag(12), 'fmt ');
  assert.equal(data.getUint32(16, true), 16);
  assert.equal(data.getUint16(20, true), 1);
  assert.equal(data.getUint16(22, true), 1);
  assert.equal(data.getUint32(24, true), rate);
  assert.equal(data.getUint32(28, true), 2 * rate);
  assert.equal(data.getUint16(32, true), 2);
  assert.equal(data.getUint16(34, true), 16);
  assert.equal(tag(36), 'data');
  assert.equal(data.getUint32(40, true), wav.length - 44);
  bars.forEach((layers, bar) => {
    const pcm = renderBar({ layers, bar, bpm, sampleRate: rate });
    for (let i = 0; i < frames; i++) {
      const sample = data.getInt16(44 + 2 * (bar * frames + i), true);
      assert.ok(sample === Math.round(pcm[i] * 32767));
    }
  });
});

test('invalid input is rejected before expensive allocation', () => {
  for (const invalid of [
    { bpm: NaN }, { bpm: 59 }, { bpm: 181 }, { sampleRate: 1e9 },
    { bar: -1 }, { bar: 0.5 }, { layers: ['undo'] }, { layers: 'keys' },
  ]) assert.throws(() => renderBar({ ...options, ...invalid }), RangeError);
  assert.throws(() => renderWav(Array(65).fill([]), 60), RangeError);
  assert.throws(() => renderWav([band, ['undo']], 100), RangeError);
  assert.equal(renderWav(Array(64).fill([]), 180, 8000).length, 44 + 64 * 10667 * 2);
});

test('player waits for resume, compensates for late starts and cancels future bars', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'AudioContext', previous);
    else delete globalThis.AudioContext;
  });
  let context;
  const sources = [];
  globalThis.AudioContext = class {
    constructor() {
      context = this;
      this.currentTime = 5;
      this.sampleRate = 16000;
    }
    async resume() {}
    createBuffer(channels, length, rate) {
      assert.equal(channels, 1);
      assert.equal(rate, this.sampleRate);
      assert.equal(length, 38400);
      this.currentTime += 0.125; // Simulate synthesis taking time.
      return { getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      const source = {
        connect() {},
        disconnect() { this.disconnected = true; },
        start(time, offset) { this.startAt = [time, offset]; },
        stop() { this.stops = (this.stops || 0) + 1; },
      };
      sources.push(source);
      return source;
    }
  };
  const player = createPlayer();
  player.schedule(options);
  assert.equal(context, undefined);
  const pending = player.resume();
  player.stop();
  await pending;
  player.schedule(options);
  assert.equal(sources.length, 0);
  await player.resume();
  player.schedule({ ...options, delayMs: 500 });
  assert.deepEqual(sources[0].startAt, [5.5, 0]);
  player.schedule({ ...options, delayMs: -250 });
  assert.deepEqual(sources[1].startAt, [5.25, 0.375]);
  player.schedule({ ...options, delayMs: -2500 });
  player.schedule({ ...options, delayMs: -2350 });
  player.schedule({ ...options, layers: [] });
  assert.equal(sources.length, 2);
  sources[1].onended();
  assert.ok(sources[1].disconnected);
  player.stop();
  player.stop();
  assert.equal(sources[0].stops, 1);
  assert.equal(sources[1].stops, undefined);
  player.schedule(options);
  assert.equal(sources.length, 2);
  await player.resume();
  player.schedule(options);
  assert.equal(sources.length, 3);
  player.stop();
});
