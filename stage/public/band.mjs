// SPDX-License-Identifier: Apache-2.0

// A four-bar turnaround in C. Notes use MIDI pitches and sixteenth-note
// positions. Keep the top line separate so it can answer the chord stabs.
const score = [
  { // Dm9
    chord: [50, 57, 60, 64, 65],
    melody: [[2, 76, 3], [5, 74, 2], [6, 72, 4], [11, 69, 4]],
    bass: [[0, 38, 5], [6, 45, 2], [8, 50, 3], [11, 48, 2], [14, 45, 2]],
  },
  { // G13
    chord: [53, 55, 59, 62, 64],
    melody: [[2, 71, 3], [5, 74, 2], [6, 76, 4], [10, 79, 2], [13, 74, 3]],
    bass: [[0, 31, 5], [6, 38, 2], [8, 43, 3], [11, 40, 2], [14, 35, 2]],
  },
  { // Cmaj9
    chord: [52, 55, 59, 60, 62],
    melody: [[0, 76, 6], [6, 74, 2], [8, 71, 4], [12, 67, 4]],
    bass: [[0, 36, 5], [6, 43, 2], [8, 48, 3], [11, 47, 2], [14, 43, 2]],
  },
  { // A9
    chord: [52, 55, 57, 61, 71],
    melody: [[2, 69, 2], [4, 71, 3], [7, 73, 3], [10, 76, 3], [14, 73, 2]],
    bass: [[0, 33, 5], [6, 40, 2], [8, 45, 3], [11, 40, 2], [13, 35, 1], [14, 37, 2]],
  },
];

const tau = 2 * Math.PI;
// A 64 KiB sine table keeps the cost of polyphony low on the UI thread.
const cycle = 16384;
const table = Float32Array.from({ length: cycle }, (_, i) => Math.sin(tau * i / cycle));
const sine = phase => table[(phase + 0.5) & (cycle - 1)];
const frequency = note => 440 * 2 ** ((note - 69) / 12);
const voices = ['kick', 'bass', 'keys'];

function framesPerBar(bpm, rate) {
  if (!Number.isFinite(bpm) || bpm < 60 || bpm > 180) throw new RangeError('Expected 60–180 BPM');
  if (!Number.isInteger(rate) || rate < 8000 || rate > 96000) throw new RangeError('Expected 8–96 kHz');
  return Math.round(rate * 240 / bpm);
}

function layerMask(layers) {
  if (!Array.isArray(layers) || layers.some(id => !voices.includes(id))) {
    throw new RangeError('Expected an array of kick, bass or keys');
  }
  return voices.reduce((mask, id, i) => layers.includes(id) ? mask | (1 << i) : mask, 0);
}

// Push alternate sixteenths slightly behind the grid.
function onset(length, step) {
  return Math.round(length * (step + (step % 2 ? 0.10 : 0)) / 16);
}

function pitched(out, rate, step, note, span, level, bass = false, roll = 0) {
  const start = onset(out.length, step) + Math.round(roll * rate);
  const end = Math.min(out.length, onset(out.length, step + span));
  const attack = rate * (bass ? 0.012 : 0.006);
  const release = Math.min((end - start) * 0.45, rate * (bass ? 0.055 : 0.16));
  const phaseStep = cycle * frequency(note) / rate;
  const decay = Math.exp(-(bass ? 1.2 : 2.2) / rate);
  const damping = Math.exp(-(bass ? 6 : 12) / rate);
  let bright = 1;
  for (let i = start; i < end; i++) {
    const t = i - start;
    const p = phaseStep * t;
    const fundamental = sine(p);
    // Keep mids in the bass for small speakers. A detuned tine dies away
    // earlier than the body of the electric piano.
    const body = bass
      ? 0.70 * fundamental + 0.34 * sine(2 * p)
        + (0.19 + 0.12 * bright) * sine(3 * p) + 0.11 * sine(5 * p)
      : 0.75 * fundamental + 0.25 * sine(1.003 * p)
        + 0.19 * sine(2 * p) + 0.23 * bright * sine(3.98 * p);
    out[i] += level * body * Math.min(1, t / attack, (end - i - 1) / release);
    level *= decay;
    bright *= damping;
  }
}

function piano(out, rate, phrase) {
  for (const [step, span, gain] of [[0, 6, 1], [6, 4, 0.72], [10, 6, 0.87]]) {
    phrase.chord.forEach((note, i) => pitched(out, rate, step, note, span, 0.050 * gain, false, i * 0.006));
  }
  for (const [step, note, span] of phrase.melody) pitched(out, rate, step, note, span, 0.117);
  // A quiet, low-passed dotted eighth echo with a soft tail.
  const delay = onset(out.length, 3);
  let echo = 0;
  for (let i = delay; i < out.length; i++) {
    echo += (out[i - delay] - echo) * Math.min(1, 8000 / rate);
    out[i] += echo * 0.16 * Math.min(1, (out.length - i - 1) / (rate * 0.08));
  }
}

function drums(out, rate, index) {
  // Seeded noise gives identical transients on replay and in the WAV.
  let seed = 1729 + index;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  function hit(step, type, gain, seconds) {
    const start = onset(out.length, step);
    const count = Math.min(out.length - start, Math.round(seconds * rate));
    const decay = Math.exp(-5 / (seconds * rate));
    const bend = Math.exp(-36 / rate);
    const cutoff = 1 - Math.exp(-tau * (type === 'hat' ? 4200 : 1800) / rate);
    let low = 0, pitch = 1, phase = 0;
    for (let i = 0; i < count; i++) {
      const n = noise();
      low += cutoff * (n - low);
      let sound;
      if (type === 'kick') {
        phase += cycle * (54 + 128 * pitch) / rate;
        sound = sine(phase) + 0.16 * sine(2 * phase) + 0.12 * pitch * pitch * n;
      } else if (type === 'snare') {
        phase += cycle * (178 + 48 * pitch) / rate;
        sound = 0.53 * pitch * sine(phase) + 0.6 * low + 0.31 * n;
      } else {
        sound = n - low;
      }
      out[start + i] += sound * gain * Math.min(1, i / (rate * 0.001), (count - i - 1) / (rate * 0.018));
      gain *= decay;
      pitch *= bend;
    }
  }
  for (const step of [0, 6, 8, index % 2 ? 11 : 14]) hit(step, 'kick', step % 8 ? 0.30 : 0.41, 0.38);
  for (const step of [4, 12]) hit(step, 'snare', 0.29, 0.30);
  if (index === 3) for (const step of [13, 15]) hit(step, 'snare', 0.15, 0.14);
  for (let step = 0; step < 16; step += 2) hit(step, 'hat', step % 4 ? 0.126 : 0.070, step === 10 ? 0.23 : 0.105);
}

function mix(index, mask, frames, rate) {
  const out = new Float32Array(frames);
  const phrase = score[index];
  if (mask & 4) piano(out, rate, phrase);
  if (mask & 2) for (const [step, note, span] of phrase.bass) pitched(out, rate, step, note, span, 0.24, true);
  if (mask & 1) drums(out, rate, index);
  return out;
}

export function renderBar({ bar, bpm, layers, sampleRate = 44100 }) {
  if (!Number.isSafeInteger(bar) || bar < 0) throw new RangeError('Expected a non-negative bar number');
  return mix(bar % score.length, layerMask(layers), framesPerBar(bpm, sampleRate), sampleRate);
}

export function renderWav(bars, bpm, sampleRate = 44100) {
  if (!Array.isArray(bars) || bars.length > 64) throw new RangeError('Expected up to 64 bars');
  const masks = Array.from(bars, layerMask);
  const frames = framesPerBar(bpm, sampleRate);
  const size = frames * 2 * masks.length;
  const bytes = new Uint8Array(44 + size);
  const view = new DataView(bytes.buffer);
  const tag = (offset, name) => {
    for (let i = 0; i < name.length; i++) bytes[offset + i] = name.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, size + 36, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, size, true);
  // Retain only byte offsets. Identical bars can reuse the encoded PCM.
  const offsets = new Map();
  masks.forEach((mask, bar) => {
    if (!mask) return;
    const index = bar % score.length;
    const key = index * 8 + mask;
    const start = 44 + bar * frames * 2;
    if (offsets.has(key)) {
      const from = offsets.get(key);
      bytes.copyWithin(start, from, from + frames * 2);
      return;
    }
    const pcm = mix(index, mask, frames, sampleRate);
    for (let i = 0; i < frames; i++) {
      view.setInt16(start + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), true);
    }
    offsets.set(key, start);
  });
  return bytes;
}

export function createPlayer() {
  let context;
  let enabled = false;
  let generation = 0;
  const active = new Set();
  return {
    async resume() {
      const attempt = ++generation;
      if (!context || context.state === 'closed') {
        const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
        context = new AudioContext();
      }
      await context.resume();
      if (generation === attempt) enabled = true;
    },
    schedule({ bar, bpm, layers, delayMs = 0 }) {
      if (!enabled || !layers.length) return;
      if (!Number.isFinite(delayMs)) throw new RangeError('Expected a finite delay');
      const when = context.currentTime + delayMs / 1000;
      if (delayMs <= -240000 / bpm) return;
      const sampleRate = context.sampleRate;
      const pcm = renderBar({ bar, bpm, layers, sampleRate });
      const buffer = context.createBuffer(1, pcm.length, sampleRate);
      buffer.getChannelData(0).set(pcm);
      // Measure after synthesis so a slow device still lands on the beat.
      const now = context.currentTime;
      const offset = Math.max(0, now - when);
      if (offset >= pcm.length / sampleRate) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        active.delete(source);
        source.disconnect();
      };
      source.start(Math.max(when, now), offset);
      active.add(source);
    },
    stop() {
      enabled = false;
      generation++;
      for (const source of active) source.stop();
      active.clear();
    },
  };
}
