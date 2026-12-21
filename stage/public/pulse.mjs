// SPDX-License-Identifier: Apache-2.0

const clampPeriod = seconds => Math.max(60 / 180, Math.min(60 / 60, seconds));
const timeout = 2.5; // beats without an accepted onset

// Feed all methods seconds on the same audio clock. A sparse cue
// (one clap, tap or kick per beat) gives the initial tempo hint meaning:
// equally spaced eighths and quarters are otherwise ambiguous.
export class Pulse {
  constructor({ bpm = 100 } = {}) {
    if (!Number.isFinite(bpm) || bpm < 60 || bpm > 180) throw new RangeError('Expected 60–180 BPM');
    this.period = 60 / bpm;
    this.lastOnset = null;
    this.anchor = 0;
    this.index = 0;
    this.hits = 0;
    this.epoch = 0;
    this.lastFrame = -Infinity;
    this.denseUntil = -Infinity;
    this.refractory = -Infinity;
  }

  // A delayed capture callback cannot revive a grid the scheduler stopped.
  forget() {
    this.hits = 0;
    this.lastOnset = null;
    this.index = 0;
  }

  // Returns true only for observations used to update the grid.
  tap(time, prominent = true) {
    if (!Number.isFinite(time)) throw new RangeError('Expected finite seconds');
    const p = this.period;
    const gap = time - this.lastOnset;
    // Give the very first interval room to cover even a 60 BPM cue.
    if (!this.hits || (gap >= timeout * p && (this.hits > 1 || gap > 1.06))) {
      this.anchor = this.lastOnset = time;
      this.hits = 1;
      this.index = 0;
      this.denseUntil = -Infinity;
      this.lastError = 0;
      this.epoch++;
      return true;
    }

    // Prominent subdivisions need a tighter gate and smaller
    // corrections until there is consistent evidence for a tempo change.
    if (prominent && this.hits >= 3 && gap >= 0.12 && gap < 0.78 * p) {
      this.denseUntil = time + 4 * p;
    }
    const dense = time < this.denseUntil;
    if (gap < 0.30) return false; // duplicates, echoes and stale input
    // A stray sound at startup may have contaminated the first interval.
    // Allow the second interval to replace it before committing to a grid.
    if (this.hits === 2 && gap > 0.65 * p && gap < 1.4 * p && Math.abs(gap - p) > 0.13 * p) {
      this.hits = 1;
      this.index = 0;
    }
    if (this.hits === 1) {
      // Prefer the hint for close octave ties, otherwise use the first
      // playable interval. A missing first beat may span two periods.
      if (Math.abs(2 * gap - p) < 0.08 * p) return false;
      const beats = gap > 1.06 || Math.abs(gap / 2 - p) < 0.08 * p ? 2 : 1;
      this.period = clampPeriod(gap / beats);
      this.index += beats;
      this.anchor = time;
    } else {
      const beats = Math.round((time - this.anchor) / p);
      const predicted = this.anchor + beats * p;
      const error = time - predicted;
      if (beats < 1 || beats > 2 || Math.abs(error) > (this.hits === 2 ? 0.13 : dense ? 0.125 : 0.21) * p) {
        return false;
      }
      // A phase-locked loop. Correct phase quickly, frequency more
      // slowly, spreading a missed beat's timing error over both beats.
      // Ease towards a new tempo if consecutive beats drift in one direction.
      const trend = error * this.lastError > 0.0004 * p * p;
      const phaseGain = dense ? (trend ? 0.60 : 0.32) : 0.70;
      const tempoGain = dense ? (trend ? 0.30 : 0.08) : 0.46;
      this.anchor = predicted + phaseGain * error;
      this.period = clampPeriod(p + tempoGain * error / beats);
      this.lastError = error;
      this.index += beats;
    }
    this.hits++;
    this.lastOnset = time;
    return true;
  }

  // One linear RMS value per 5 ms window, timestamped at its start.
  // A native audio host can use this directly without sharing raw PCM.
  level(rms, time) {
    if (!Number.isFinite(rms) || rms < 0 || !Number.isFinite(time)) {
      throw new RangeError('Expected non-negative RMS and finite seconds');
    }
    if (time <= this.lastFrame) return false;
    if (time - this.lastFrame > 0.1) {
      this.peak = 0;
      this.average = 0.003; // avoid counting the initial noise floor as a hit
    }
    this.lastFrame = time;
    // Reject sustained sound and suppress quiet subdivisions at startup.
    const early = this.hits === 1 && time - this.lastOnset < 0.85 * this.period;
    const threshold = Math.max(0.001, 2.6 * this.average, (early ? 0.4 : 0.06) * this.peak);
    this.average += 0.11 * (rms - this.average);
    this.peak = Math.max(rms, 0.995 * this.peak);
    if (time < this.refractory || rms <= threshold) return false;
    const used = this.tap(time, rms >= 0.35 * this.peak);
    this.refractory = time + (used ? 0.1 : 0.035);
    return used;
  }

  // Fixed 5 ms RMS windows straddle callback boundaries. No individual
  // samples survive the callback.
  push(samples, rate, start) {
    if (!(samples instanceof Float32Array)) throw new TypeError('Expected mono Float32Array');
    if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 || !Number.isFinite(start)) {
      throw new RangeError('Expected 8–192 kHz and finite seconds');
    }
    if (rate !== this.rate || Math.abs(start - this.end) > 1 / rate) {
      this.rate = rate;
      this.window = Math.round(rate * 0.005);
      this.sum = this.count = 0;
    }
    this.end = start + samples.length / rate;
    for (let i = 0; i < samples.length; i++) {
      this.sum += samples[i] * samples[i];
      if (++this.count < this.window) continue;
      const rms = Math.sqrt(this.sum / this.window);
      this.sum = this.count = 0;
      this.level(Number.isFinite(rms) ? rms : 0, start + (i + 1 - this.window) / rate);
    }
  }

  // Read-only projection. Only follow a locked grid. Confidence is a
  // heuristic for evidence and freshness, not a calibrated probability.
  state(now) {
    if (!Number.isFinite(now)) throw new RangeError('Expected finite seconds');
    const { period, lastOnset } = this;
    const age = (now - lastOnset) / period;
    const freshness = Math.max(0, Math.min(1, (timeout - age) / (timeout - 1)));
    let offset = Math.floor((now - this.anchor) / period);
    // Protect exact beat boundaries against floating point roundoff.
    if (this.anchor + offset * period > now) offset--;
    if (this.anchor + (offset + 1) * period <= now) offset++;
    return {
      locked: this.hits >= 3 && age < timeout,
      observations: this.hits, epoch: this.epoch, bpm: 60 / period, period, lastOnset,
      lastBeat: this.anchor + offset * period,
      nextBeat: this.anchor + (offset + 1) * period,
      beatIndex: this.index + offset,
      confidence: Math.min(1, this.hits / 4) * freshness,
    };
  }
}
