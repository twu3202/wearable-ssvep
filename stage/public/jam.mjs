// SPDX-License-Identifier: Apache-2.0
import { Pulse } from './pulse.mjs';
import { checkWindow } from './session.mjs';
import config from './scenes.json' with { type:'json' };

const bits = { kick:1, bass:2, keys:4 };
const ahead = 0.085;
const deny = reason => ({ accepted:false, reason });
const maxBeats = 256;

// Audio time owns the groove. Unix milliseconds are only used to validate
// external sample windows. Network timing cannot move the beat grid.
export class Jam {
  constructor({ run, startMs, bpm = 100, decoder = false, offsetMs = 0 }) {
    if (!Number.isFinite(offsetMs) || Math.abs(offsetMs) > 150) throw new RangeError('Offset outside ±150 ms');
    this.run = run;
    this.startMs = startMs;
    this.decoder = decoder;
    this.offset = offsetMs / 1000;
    this.pulse = new Pulse({ bpm });
    this.lastSeq = -1;
    this.lastWindow = this.lastCommit = -Infinity;
    this.mask = 6;
    this.pending = null;
    this.history = [];
    this.events = [];
    this.running = true;
    this.epoch = -1;
    this.lost = false;
    this.skipped = 0;
  }

  choice(event, nowMs, manual = false) {
    if (!this.running) return deny('stopped');
    if (!event || event.run !== this.run) return deny('wrong-run');
    if (manual === this.decoder) return deny('wrong-input');
    const index = config.pads.findIndex(p => p.slot === event.slot);
    if (!manual) {
      const filtered = checkWindow(this, event, index, nowMs, config.version);
      if (filtered) return filtered;
    }
    if (index < 0) return deny('invalid');
    if (this.events.at(-1)?.beat >= maxBeats - 4) return deny('last-bar');
    const id = config.scenes.ensemble.actions[index].id;
    if (id === 'undo' && this.pending) this.pending = null;
    else {
      if (this.pending) return deny('bar-booked');
      if (id === 'undo' && !this.history.length) return deny('nothing-to-undo');
      this.pending = id;
    }
    this.lastCommit = nowMs;
    return { accepted:true, id };
  }

  nextMix() {
    if (this.pending === 'undo') this.mask = this.history.pop();
    else if (this.pending) {
      this.history.push(this.mask);
      this.mask ^= bits[this.pending];
    }
    this.pending = null;
  }

  // Called roughly every 20 ms. Scheduling is anchored to the cue index, not
  // the callback rate. Never re-trigger a beat after a phase correction.
  tick(now) {
    if (!this.running) return;
    const p = this.pulse.state(now);
    const last = this.events.at(-1);
    if (last && (now - this.events[0].at > 299 ||
        (this.events.length >= maxBeats && now >= last.at + last.period + 0.09))) {
      this.stop(now);
      return;
    }
    if (!p.locked) {
      if (this.epoch !== -1) {
        if (p.epoch === this.epoch) this.pulse.forget();
        this.epoch = -1;
        this.lost = true;
        this.pending = null;
      }
      return;
    }
    if (p.observations < 4) return;
    if (p.epoch !== this.epoch) {
      if (this.epoch !== -1) this.pending = null;
      this.epoch = p.epoch;
      this.base = last ? Math.ceil((last.beat + 1) / 4) * 4 : 0;
      this.next = 4; // four live count-in beats before bar 1
      this.lost = false;
    }
    if (this.events.length >= maxBeats) return;
    const atIndex = i => p.lastBeat + (i - p.beatIndex) * p.period + this.offset;
    // Skip expired deadlines after a long callback gap. Never burst old notes.
    if (atIndex(this.next) < now) {
      const missed = Math.ceil((now - atIndex(this.next)) / p.period);
      this.skipped += missed;
      this.next += missed;
    }
    const at = atIndex(this.next);
    if (at > now + ahead) return;
    const beat = this.base + this.next - 4;
    if (beat >= maxBeats) return this.stop(now);
    if (beat % 4 === 0) this.nextMix();
    const layers = Object.keys(bits).filter(id => this.mask & bits[id]);
    const event = { at, beat, period:p.period, layers };
    this.events.push(event);
    this.next++;
    return event;
  }

  snapshot(now) {
    const p = this.pulse.state(now);
    const current = this.events.findLast(e => e.at <= now);
    const live = this.running && p.locked && current?.beat >= this.base && this.epoch === p.epoch;
    const beat = current?.beat ?? -1;
    const mask = current ? current.layers.reduce((m, id) => m | bits[id], 0) : 6;
    return { run:this.run, state:!this.running ? 'end' : live ? 'live' : 'wait',
      bpm:p.locked && this.running ? Math.round(p.bpm) : 0, mask, beat, bar:Math.floor(beat/4)+1,
      count:p.lastOnset === null || (!p.locked && now - p.lastOnset > 2.5 * p.period)
        ? 0 : Math.max(0, Math.min(4,p.observations)), pending:this.pending };
  }

  stop(now) {
    this.running = false;
    this.pending = null;
    this.events = this.events.filter(e => e.at <= now);
  }
}

// Predictable test performance. The input changes tempo and then drops out,
// so the same tracker and sound engine can be rehearsed without a microphone.
export function demoCues() {
  let at = 0.2;
  return Array.from({ length:36 }, (_, i) => {
    const bpm = i < 8 ? 96 : i < 20 ? 96 + 2*(i-7) : i < 24 ? 120 : 120 - 2*(i-23);
    const onset = at;
    at += 60 / bpm;
    return onset;
  });
}
