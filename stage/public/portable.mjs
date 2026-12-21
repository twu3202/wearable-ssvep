// SPDX-License-Identifier: Apache-2.0
import { Session } from './session.mjs';

// This adapter runs entirely in the single-file page. A phone app embedding it
// can deliver decoded events in the same JS context without opening a socket.
export class Portable {
  constructor(config, clock) {
    const session = this.session = new Session(config);
    this.clock = clock;
    const active = () => !this.demo && session.running && session.input === 'decoder';
    this.api = Object.freeze({
      current: () => {
        const { version, run, scene, startMs, lastSeq } = session.snapshot(clock());
        return active() ? { version, run, scene, startMs, lastSeq } : null;
      },
      submit: event => active() ? session.select(event, clock()) : { accepted:false, reason:'inactive' },
    });
  }

  start(data, run, now) {
    const demo = data.input === 'demo';
    const s = this.session;
    s.start({ ...data, input:demo ? 'decoder' : data.input }, run, now);
    this.demo = demo;
    if (!demo) return;
    // Synthetic choices and rest windows still pass through every decoder gate.
    const music = data.scene === 'ensemble';
    const choices = music ? [[0.3,'left'], [1.3,'right'], [3.3,'down'], [4.3,'right'], [5.3,'up']]
                          : [[0.15,'up'], [0.35,'down'], [0.55,'right'], [0.85,'left']];
    this.events = choices.flatMap(([pos, slot], i) => {
      const atMs = Math.round(s.startMs + pos * (music ? s.barMs : 10000));
      return [{ version:1, run, seq:2*i, slot, confidence:1, atMs },
              { version:1, run, seq:2*i+1, slot:null, confidence:0, atMs:atMs+200 }];
    });
    s.endMs = s.startMs + (music ? 8 * s.barMs : 10000);
  }

  request(route, data) {
    const s = this.session;
    const now = this.clock();
    if (route === 'start') this.start(data, crypto.randomUUID(), now);
    if (route === 'stop') s.finish(now);
    if (route === 'manual') return { ...s.select(data, now, true), state:s.snapshot(now) };
    if (this.demo && s.running && this.events[0]?.atMs <= now) s.select(this.events.shift(), now);
    const value = route === 'take' ? s.take(now) : s.snapshot(now);
    if (this.demo) value.input = 'demo';
    return value;
  }
}
