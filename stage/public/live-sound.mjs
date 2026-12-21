// SPDX-License-Identifier: Apache-2.0

// A swung pocket with space for a lead. Comping positions are in beats,
// measured from the downbeat of each bar. The last bass note leads into
// the next root, including C# back to D at the turnaround.
const changes = [
  { bass: [38, 45, 48, 32], keys: [50, 53, 60, 64], comp: [0, 1.55] }, // Dm9
  { bass: [31, 38, 43, 35], keys: [43, 53, 59, 64], comp: [0, 2.55] }, // G13
  { bass: [36, 43, 47, 34], keys: [48, 52, 59, 62], comp: [0, 2] },    // Cmaj9
  { bass: [33, 40, 43, 37], keys: [45, 55, 61, 71], comp: [0, 1.55, 3] }, // A9
];

const tail = 0.09;
const cycle = 16384;
const wave = Float32Array.from({ length: cycle }, (_, i) => Math.sin(2 * Math.PI * i / cycle));
const sin = phase => wave[(phase + 0.5) & (cycle - 1)];

function checkRate(rate) {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) throw new RangeError('Expected 8–192 kHz');
}

function lengthOf(event, rate) {
  if (!event) throw new RangeError('Expected a live beat');
  const { at, beat, period, layers } = event;
  if (!Number.isFinite(at) || at < 0 || !Number.isSafeInteger(beat) || beat < 0 ||
      !Number.isFinite(period) || period < 1 / 3 || period > 1 ||
      !Array.isArray(layers) || layers.some(id => !['kick', 'bass', 'keys'].includes(id))) {
    throw new RangeError('Invalid live beat');
  }
  return Math.round((period + tail) * rate);
}

// The clock changes note lengths. Oscillator phase always advances in
// physical seconds, including the piano's fast-decaying metallic attack.
function note(out, rate, start, end, midi, gain, bass) {
  const from = Math.round(start * rate);
  const to = Math.min(out.length, Math.round(end * rate));
  const attack = (bass ? 0.008 : 0.005) * rate;
  const release = Math.min((to - from) * 0.5, (bass ? 0.065 : 0.15) * rate);
  const step = cycle * 440 * 2 ** ((midi - 69) / 12) / rate;
  const decay = Math.exp(-(bass ? 1.4 : 1.9) / rate);
  const damping = Math.exp(-10 / rate);
  let bright = 0.75;
  for (let i = from; i < to; i++) {
    const p = (i - from) * step;
    const sound = bass
      ? 0.72 * sin(p) + 0.32 * sin(2 * p) + 0.19 * sin(3 * p) + 0.12 * bright * sin(5 * p)
      : 0.8 * sin(p + 900 * bright * sin(2 * p)) + 0.2 * sin(1.002 * p)
        + 0.22 * bright * sin(3.995 * p);
    const x = Math.min(1, (i - from) / attack, (to - 1 - i) / release);
    out[i] += sound * gain * x * x * (3 - 2 * x);
    bright *= damping;
    gain *= decay;
  }
}

// Seed per hit so changing the density doesn't change the other transients.
function hit(out, rate, offset, type, gain, length, seed) {
  const from = Math.round(offset * rate);
  const count = Math.min(out.length - from, Math.round(length * rate));
  const decay = Math.exp(-5 / count);
  const bend = Math.exp(-34 / rate);
  const cutoff = 1 - Math.exp(-2 * Math.PI * (type === 'hat' ? 4400 : 2100) / rate);
  let phase = 0, pitch = 1, low = 0;
  for (let i = 0; i < count; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low += cutoff * (noise - low);
    let sound;
    if (type === 'kick') {
      phase += cycle * (53 + 127 * pitch) / rate;
      sound = sin(phase) + 0.2 * sin(2 * phase) + 0.13 * noise * pitch * pitch;
    } else if (type === 'snare') {
      phase += cycle * (191 + 54 * pitch) / rate;
      sound = 0.5 * sin(phase) * pitch + 0.42 * noise + 0.45 * low;
    } else {
      sound = noise - low;
    }
    out[from + i] += gain * sound * Math.min(1, i / (0.001 * rate), (count - 1 - i) / (0.012 * rate));
    pitch *= bend;
    gain *= decay;
  }
}

function mix(out, rate, { beat, period, layers }) {
  const bar = Math.floor(beat / 4) % changes.length;
  const pulse = beat % 4;
  const { bass, keys, comp } = changes[bar];
  const level = 0.765;
  const off = period * 0.55;
  if (layers.includes('kick')) {
    const seed = 1234 + beat % 16;
    if (pulse % 2 === 0) {
      hit(out, rate, 0, 'kick', (pulse ? 0.32 : 0.38) * level, 0.37, seed);
    } else {
      hit(out, rate, 0.008, 'snare', 0.26 * level, 0.24, seed);
    }
    hit(out, rate, 0, 'hat', 0.068 * level, 0.075, seed + 32);
    hit(out, rate, off, 'hat', 0.115 * level, pulse === 3 ? 0.19 : 0.095, seed + 48);
  }
  if (layers.includes('bass')) {
    if (pulse % 2 === 0) {
      note(out, rate, 0.004, period * (pulse ? 0.77 : 1), bass[pulse], 0.235 * level, true);
    } else if (pulse === 3 && bar % 2) {
      note(out, rate, off, period, bass[pulse], 0.18 * level, true);
    }
  }
  if (layers.includes('keys')) {
    for (const position of comp) {
      if (Math.floor(position) !== pulse) continue;
      const start = (position - pulse) * period;
      const end = pulse ? start + period * 0.47 : period + tail;
      const gain = (pulse ? 0.049 : 0.063) * level;
      keys.forEach((midi, i) => {
        note(out, rate, start + i * 0.005, end, midi, gain, false);
      });
    }
  }
}

export function createLiveSound(context) {
  const rate = context.sampleRate;
  checkRate(rate);
  const active = new Set();
  return {
    schedule(event) {
      const frames = lengthOf(event, rate);
      if (!event.layers.length || context.currentTime >= event.at + event.period) return;
      const buffer = context.createBuffer(1, frames, rate);
      const pcm = buffer.getChannelData(0);
      mix(pcm, rate, event);
      // Account for synthesis time. Fade in if joining a note mid-cycle.
      const now = context.currentTime;
      const offset = Math.max(0, now - event.at);
      if (offset >= event.period) return;
      if (offset > 0) {
        const from = Math.floor(offset * rate);
        const length = Math.round(0.003 * rate);
        for (let i = 0; i < length; i++) pcm[from + i] *= i / length;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        active.delete(source);
        source.disconnect();
      };
      source.start(Math.max(now, event.at), offset);
      active.add(source);
    },
    stop() {
      for (const source of active) source.stop();
      active.clear();
    },
  };
}

export function renderLiveWav(events, sampleRate = 44100) {
  if (!Array.isArray(events) || events.length > 256) throw new RangeError('Expected up to 256 beats');
  checkRate(sampleRate);
  let frames = 0;
  const timeline = Array.from(events, (event, i) => {
    const length = lengthOf(event, sampleRate);
    const elapsed = event.at - events[0].at;
    if ((i && event.at < events[i - 1].at) || elapsed > 300) {
      throw new RangeError('Expected chronological beats within five minutes');
    }
    const start = Math.round(elapsed * sampleRate);
    frames = Math.max(frames, start + length);
    return { event, start, length };
  });
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  const tag = (at, name) => {
    for (let i = 0; i < name.length; i++) bytes[at + i] = name.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, frames * 2, true);

  // Keep only a beat and its overlap. Add each complete Web Audio buffer
  // before quantization, leaving any longer gaps at the WAV's initial zero.
  const overlap = new Float32Array(Math.round((1 + tail) * sampleRate));
  const buffer = new Float32Array(overlap.length);
  timeline.forEach(({ event, start, length }, i) => {
    mix(buffer.subarray(0, length).fill(0), sampleRate, event);
    for (let j = 0; j < length; j++) overlap[j] += buffer[j];
    const count = Math.min(overlap.length, (timeline[i + 1]?.start ?? frames) - start);
    for (let j = 0; j < count; j++) {
      view.setInt16(44 + 2 * (start + j), Math.round(Math.max(-1, Math.min(1, overlap[j])) * 32767), true);
    }
    overlap.copyWithin(0, count);
    overlap.fill(0, overlap.length - count);
  });
  return bytes;
}
