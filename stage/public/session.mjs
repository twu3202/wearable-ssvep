// SPDX-License-Identifier: Apache-2.0
// The browser rehearsal and the local decoder bridge share this state machine.
// All times are milliseconds on the host clock. No signal processing runs here.
export const LEAD_MS = 320;
export const MAX_BARS = 64;
export const LINK_MS = 900;
export const MAX_AGE_MS = 1000;
const INPUTS = ['manual', 'decoder', 'linked'];
const MAX_CUTS = 4096;
const MAX_TAKE_MS = 2 * 60 * 60 * 1000;

export class Session {
  constructor(config) {
    this.config = config;
    this.running = false;
    this.run = 'idle';
    this.scene = 'drums';
    this.revision = 0;
    this.feedback = 'Ready';
    this.lastPortal = -Infinity;
    this.bench = false;
    this.rejected = 0;
  }

  start({ scene, bpm = 100, input = 'manual' }, run, now) {
    if (this.running) throw new Error('Stop the current take first');
    if (!['drums', 'ensemble'].includes(scene) || !INPUTS.includes(input) ||
        !Number.isInteger(bpm) || bpm < 60 || bpm > 180) throw new Error('Invalid take settings');
    this.run = run;
    this.scene = scene;
    this.bpm = bpm;
    this.input = input;
    this.running = true;
    this.barMs = 240000 / bpm;
    this.startMs = now + (scene === 'ensemble' ? 250 : 0);
    this.endMs = this.startMs + (scene === 'ensemble' ? this.barMs * MAX_BARS : MAX_TAKE_MS);
    this.cuts = [{ id: 'wide', atMs: 0 }];
    this.bars = [];
    this.layers = ['kick'];
    this.history = [];
    this.pending = null;
    this.accepted = this.rejected = 0;
    this.lastReason = '';
    this.lastSeq = -1;
    this.lastWindow = -Infinity;
    this.lastCommit = -Infinity;
    this.held = false;
    this.lastPortal = -Infinity;
    this.bench = false;
    this.feedback = scene === 'drums' ? 'Wide' : 'Drums';
    this.revision++;
    this.tick(now);
  }

  // A display must echo the *current* run. A polling preview is not an
  // assertion that the stimulus is active. Never arm over the network.
  display(now, run, mode, trial) {
    this.tick(now);
    if (run === this.run && (mode === 'preview' || mode === 'bench')) {
      const bench = mode === 'bench' &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(trial);
      if (bench && (!this.bench || this.trial !== trial || now - this.lastPortal > LINK_MS)) {
        this.benchSince = now;
      }
      this.lastPortal = now;
      this.bench = bench;
      this.trial = trial;
    }
    const { version } = this.config;
    const { scene, running, feedback, revision } = this;
    return { version, run: this.run, scene, running, feedback, revision };
  }

  tick(now) {
    if (!this.running) return;
    if (now >= this.endMs) return this.finish(this.endMs);
    this.schedule(now);
  }

  schedule(now) {
    if (this.scene === 'ensemble') {
      // Lock a bar a little early so Web Audio can schedule it on the audio
      // clock. A decision after this deadline belongs to the following bar.
      while (this.bars.length < MAX_BARS &&
             this.startMs + this.bars.length * this.barMs < this.endMs &&
             this.startMs + this.bars.length * this.barMs <= now + LEAD_MS) {
        if (this.pending) {
          if (this.pending === 'undo') this.layers = this.history.pop();
          else {
            this.history.push(this.layers);
            const id = this.pending;
            this.layers = this.layers.includes(id) ? this.layers.filter(x => x !== id) : [...this.layers, id];
          }
          this.pending = null;
        }
        this.bars.push(this.layers);
      }
    }
  }

  finish(now) {
    if (!this.running) return;
    this.endMs = Math.min(this.endMs, now);
    this.schedule(this.endMs);
    this.running = false;
    this.pending = null;
    this.feedback = 'Stopped';
    this.revision++;
  }

  // Compare absolute boundaries computed on the same clock as scheduling.
  // Subtracting two epoch timestamps can add a phantom bar at fractional BPM intervals.
  startedBars() {
    return this.bars.findLastIndex((_, i) => this.startMs + i * this.barMs < this.endMs) + 1;
  }

  reject(reason) {
    this.rejected++;
    this.lastReason = reason;
    return { accepted: false, reason };
  }

  select(event, now, manual = false) {
    this.tick(now);
    if (!this.running) return { accepted: false, reason: 'stopped' };
    if (!event || event.run !== this.run) return { accepted: false, reason: 'wrong-run' };
    if (manual !== (this.input === 'manual')) return this.reject('wrong-input');
    const index = this.config.pads.findIndex(p => p.slot === event.slot);
    if (!manual) {
      const filtered = checkWindow(this, event, index, now, this.config.version);
      if (filtered) return filtered.reason === 'released' ? filtered : this.reject(filtered.reason);
    }
    if (index < 0) return this.reject('invalid');
    const { id, label } = this.config.scenes[this.scene].actions[index];
    if (this.scene === 'drums') {
      if (this.cuts.at(-1).id === id) return this.reject('unchanged');
      if (this.cuts.length >= MAX_CUTS) return this.reject('take-full');
      this.cuts.push({ id, atMs: now - this.startMs });
      this.feedback = label;
    } else {
      if (this.bars.length >= MAX_BARS) return this.reject('last-bar');
      if (id === 'undo' && this.pending !== null) {
        this.pending = null;
        this.feedback = 'Cancelled';
      } else {
        if (this.pending !== null) return this.reject('bar-booked');
        if (id === 'undo' && !this.history.length) return this.reject('nothing-to-undo');
        this.pending = id;
        const verb = id === 'undo' ? '' : this.layers.includes(id) ? '- ' : '+ ';
        this.feedback = `${verb}${label} @ ${this.bars.length + 1}`;
      }
    }
    this.lastCommit = now;
    this.lastReason = '';
    this.revision++;
    this.accepted++;
    return { accepted: true, id, revision: this.revision };
  }

  snapshot(now) {
    this.tick(now);
    const display = this.display(now);
    if (this.run === 'idle') return { ...display, nowMs: now };
    const { startMs, input, bpm, barMs, pending, accepted, rejected, lastReason } = this;
    const durationMs = Math.max(0, (this.running ? now : this.endMs) - startMs);
    const index = this.running ? Math.min(MAX_BARS - 1, Math.floor(durationMs / barMs)) :
      Math.max(0, this.startedBars() - 1);
    const link = now - this.lastPortal > LINK_MS ? 'offline' : this.bench ? 'bench' : 'preview';
    return { ...display, nowMs: now, startMs, durationMs, input, bpm, barMs, link,
      accepted, rejected, lastReason, lastSeq: this.lastSeq, pending, bar: index, pendingBar: pending ? this.bars.length : null,
      recent: this.cuts.slice(-8), audio: this.bars.slice(index).map((layers, i) =>
        ({ layers, bar: i + index, atMs: startMs + (i + index) * barMs })) };
  }

  take(now) {
    const state = this.snapshot(now);
    if (this.run === 'idle' || this.running) throw new Error('Finish a take first');
    const { version, run, scene, input, startMs, bpm, accepted, rejected } = state;
    const body = { version, run, scene, input, startMs, accepted, rejected };
    if (scene === 'drums') {
      const durationMs = Math.max(1, state.durationMs, this.cuts.at(-1).atMs + 1);
      return { ...body, durationMs, cuts: this.cuts.slice() };
    }
    // Export whole bars that actually started, never a queued future change.
    const count = this.startedBars();
    return { ...body, bpm, durationMs: state.durationMs, bars: this.bars.slice(0, count) };
  }
}

// Both clocks share decision semantics. A confirmed rest unlocks the next
// choice, even when the backing is waiting for the musician's next downbeat.
export function checkWindow(gate, event, index, now, version) {
  const deny = reason => ({ accepted: false, reason });
  const { seq, atMs, confidence, slot } = event;
  if (event.version !== version || !Number.isSafeInteger(seq) || seq < 0 ||
      !Number.isSafeInteger(atMs) || !Number.isFinite(confidence) ||
      confidence < 0 || confidence > 1 || (slot === null ? confidence !== 0 : index < 0)) return deny('invalid');
  if (seq <= gate.lastSeq) return deny('out-of-order');
  gate.lastSeq = seq;
  if (atMs < gate.startMs || now - atMs > MAX_AGE_MS || atMs > now + 100) return deny('stale');
  if (gate.input === 'linked' && (!gate.bench || now - gate.lastPortal > LINK_MS ||
      atMs < gate.benchSince)) return deny('no-active-display');
  // A delayed rest window must not unlock a newer command.
  if (atMs <= gate.lastWindow) return deny('old-window');
  gate.lastWindow = atMs;
  if (slot === null) {
    gate.held = false;
    return deny('released');
  }
  if (confidence < 0.8) return deny('low-confidence');
  if (gate.held) return deny('held');
  if (now - gate.lastCommit < 500) return deny('cooldown');
  gate.held = true;
  return null;
}
