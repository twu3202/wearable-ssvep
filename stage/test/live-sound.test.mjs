// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveSound, renderLiveWav } from '../public/live-sound.mjs';

const band = ['kick', 'bass', 'keys'];
const event = { at: 10, period: 0.5, beat: 0, layers: band };
const samples = wav => new Int16Array(wav.buffer, 44);

function audioClock(sampleRate = 16000) {
  return {
    sampleRate, sources: [], currentTime: 8, delay: 0, destination: {},
    createBuffer(channels, length, rate) {
      assert.equal(channels, 1);
      assert.equal(rate, sampleRate);
      this.currentTime += this.delay;
      const pcm = new Float32Array(length);
      return { getChannelData: () => pcm };
    },
    createBufferSource() {
      const source = {
        connect() {},
        start(at, offset) { this.startAt = [at, offset]; },
        stop() { this.stops = (this.stops || 0) + 1; },
        disconnect() { this.disconnected = true; },
      };
      this.sources.push(source);
      return source;
    },
  };
}

test('live source timing accounts for rendering, skips missed beats and survives stop', () => {
  const clock = audioClock();
  const sound = createLiveSound(clock);
  sound.schedule(event);
  const [first] = clock.sources;
  assert.deepEqual(first.startAt, [10, 0]);
  clock.currentTime = 10;
  clock.delay = 0.125;
  sound.schedule(event);
  const second = clock.sources[1];
  assert.deepEqual(second.startAt, [10.125, 0.125]);
  assert.equal(Math.abs(second.buffer.getChannelData(0)[2000]), 0);
  clock.currentTime = 10.4;
  sound.schedule(event); // deadline passes during synthesis
  sound.schedule(event); // already expired
  sound.schedule({ ...event, at: 11, layers: [] });
  assert.equal(clock.sources.length, 2);
  first.onended();
  assert.ok(first.disconnected);
  sound.schedule({ ...event, at: 15 });
  sound.stop();
  sound.stop();
  assert.deepEqual(clock.sources.map(source => source.stops), [undefined, 1, 1]);
  sound.schedule({ ...event, at: 16 });
  assert.deepEqual(clock.sources[3].startAt, [16, 0]);
});

test('WAV reproduces on-time live buffers with tempo changes, release overlap and a pause', () => {
  const rate = 44100;
  const clock = audioClock(rate);
  const sound = createLiveSound(clock);
  const events = [10, 10.4987, 10.93, 11.312, 13].map((at, beat) => ({
    ...event, at, beat, period: 60 / (120 + 13 * beat),
  }));
  events.forEach(e => sound.schedule(e));
  const wav = renderLiveWav(events);
  assert.ok(wav instanceof Uint8Array);
  const view = new DataView(wav.buffer);
  const tag = at => String.fromCharCode(...wav.slice(at, at + 4));
  assert.equal(tag(0), 'RIFF');
  assert.equal(tag(8), 'WAVE');
  assert.equal(tag(12), 'fmt ');
  assert.equal(tag(36), 'data');
  assert.equal(view.getUint32(4, true), wav.length - 8);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), rate);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), wav.length - 44);
  const expected = new Float32Array(3 * rate + Math.round((events.at(-1).period + 0.09) * rate));
  for (const source of clock.sources) {
    const from = Math.round((source.startAt[0] - 10) * rate);
    const pcm = source.buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) expected[from + i] += pcm[i];
  }
  assert.deepEqual(samples(wav), Int16Array.from(expected, x => Math.round(x * 32767)));
});

test('tempo changes preserve bass waveforms and each chord tone', t => {
  const rate = 16000;
  const harmonies = [[38, 50, 53, 60, 64], [31, 43, 53, 59, 64],
    [36, 48, 52, 59, 62], [33, 45, 55, 61, 71]];
  // Measure the amplitude of each expected partial through a Hann window.
  function amplitude(pcm, midi) {
    const step = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) / rate;
    let x = 0, y = 0;
    for (let i = 0; i < pcm.length; i++) {
      const sample = pcm[i] * (1 - Math.cos(2 * Math.PI * i / pcm.length));
      x += sample * Math.sin(i * step);
      y += sample * Math.cos(i * step);
    }
    return 2 * Math.hypot(x, y) / (pcm.length * 32767);
  }
  let minimum = 1;
  harmonies.forEach(([root, ...chord], bar) => {
    for (const layer of ['keys', 'bass']) {
      const attack = period => samples(renderLiveWav([
        { ...event, beat: bar * 4, period, layers: [layer] },
      ], rate)).slice(0, 0.25 * rate);
      const pcm = attack(1 / 3);
      assert.deepEqual(pcm, attack(1));
      for (const midi of layer === 'keys' ? chord : [root]) {
        minimum = Math.min(minimum, amplitude(pcm, midi));
      }
    }
  });
  t.diagnostic(`Weakest of 20 target tones over 250 ms: ${minimum.toFixed(3)} full scale`);
  assert.ok(minimum > 0.03);
});

test('parts are additive with distinct rests', () => {
  const render = (layers, beat = 0) =>
    samples(renderLiveWav([{ ...event, layers, beat }], 16000));
  const solos = band.map(layer => render([layer]));
  for (let mask = 0; mask < 8; mask++) {
    const pcm = render(band.filter((_, i) => mask & (1 << i)));
    for (let i = 0; i < pcm.length; i++) {
      const sum = (mask & 1 ? solos[0][i] : 0) + (mask & 2 ? solos[1][i] : 0)
        + (mask & 4 ? solos[2][i] : 0);
      assert.ok(Math.abs(sum - pcm[i]) <= 1);
    }
    assert.equal(pcm[0], 0);
    assert.equal(pcm.at(-1), 0);
  }
  assert.deepEqual(render(band), render(band, 16));
  assert.deepEqual(render(['keys'], 2), render([]));
  assert.deepEqual(render(['bass'], 1), render([]));
  assert.notDeepEqual(render(['bass'], 7), render([]));
  assert.notDeepEqual(render(band, 0), render([]));
});

test('accompaniment keeps headroom at changing tempi and sample rates', t => {
  const start = performance.now();
  let peak = 0, sum = 0, power = 0, count = 0;
  for (const [rate, bpm] of [[8000, 60], [44100, 107], [48000, 180], [96000, 139], [192000, 168]]) {
    const events = Array.from({ length: 16 }, (_, beat) => ({
      ...event, beat, at: event.at + beat * 60 / bpm, period: 60 / bpm,
    }));
    const pcm = samples(renderLiveWav(events, rate));
    count += pcm.length;
    for (const sample of pcm) {
      const x = sample / 32767;
      peak = Math.max(peak, Math.abs(x));
      power += x * x;
      sum += x;
    }
  }
  const ms = performance.now() - start;
  const rms = Math.sqrt(power / count);
  t.diagnostic(`80 beats with WAV encoding and level scan: ${ms.toFixed(1)} ms, peak ${peak.toFixed(3)}, RMS ${rms.toFixed(3)}, DC ${(sum / count).toFixed(5)}`);
  assert.ok(peak > 0.4 && peak < 0.9);
  assert.ok(rms > 0.05 && rms < 0.2);
  assert.ok(Math.abs(sum / count) < 0.001);
  assert.ok(ms < 4000);
});

test('invalid beats and unbounded captures are rejected before synthesis', () => {
  const clock = audioClock();
  const sound = createLiveSound(clock);
  for (const bad of [
    { at: NaN }, { at: -1 }, { beat: -1 }, { beat: 2.5 }, { period: 0.33 },
    { period: 1.1 }, { layers: ['unknown'] },
  ]) {
    assert.throws(() => sound.schedule({ ...event, ...bad }), RangeError);
    assert.throws(() => renderLiveWav([{ ...event, ...bad }]), RangeError);
  }
  assert.equal(clock.sources.length, 0);
  assert.equal(renderLiveWav([]).length, 44);
  assert.throws(() => renderLiveWav([], 1e9), RangeError);
  assert.throws(() => renderLiveWav(Array(257).fill(event)), RangeError);
  assert.throws(() => renderLiveWav([event, { ...event, at: 9 }]), RangeError);
  assert.throws(() => renderLiveWav([event, { ...event, at: 1e9 }]), RangeError);
});
