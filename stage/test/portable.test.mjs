// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Portable } from '../public/portable.mjs';

const config = JSON.parse(readFileSync(new URL('../public/scenes.json', import.meta.url), 'utf8'));

test('embedded decoder binds to one run and cannot cross into manual or demo', () => {
  let t = 1000;
  const phone = new Portable(config, () => t);
  const api = phone.api;
  assert.equal(api.current(), null);
  const { run } = phone.request('start', { scene:'drums', input:'decoder' });
  assert.equal(api.current().run, run);
  const event = { run, seq:0, slot:'right', version:1, atMs:t, confidence:0.91 };
  assert.equal(api.submit(event).id, 'split');
  assert.equal(api.submit(event).reason, 'out-of-order');
  t += 500;
  phone.request('stop');
  assert.equal(phone.request('take').cuts[1].id, 'split');
  for (const input of ['manual','demo','decoder']) {
    phone.request('start', { scene:'drums', input });
    assert.equal(api.submit(event).reason, input === 'decoder' ? 'wrong-run' : 'inactive');
    phone.request('stop');
  }
});

test('an eight-bar simulated arrangement reaches the expected layers over a range of tempos', () => {
  for (const bpm of [60, 100, 113, 150, 180]) {
    let t = 1797851112237;
    const phone = new Portable(config, () => t);
    phone.request('start', { scene:'ensemble', input:'demo', bpm });
    while (phone.request('state').running) t += 90;
    const take = phone.request('take');
    assert.equal(take.input, 'demo');
    assert.equal(take.accepted, 5);
    assert.equal(take.rejected, 0);
    assert.deepEqual(take.bars.map(list => list.join('+')),
      ['kick','kick+bass','kick+bass+keys','kick+bass+keys','kick+bass','kick+bass+keys','bass+keys','bass+keys']);
  }
});

test('synthetic camera choices produce a portable cut list', () => {
  let t = 0;
  const phone = new Portable(config, () => t);
  phone.request('start', { scene:'drums', input:'demo' });
  while (phone.request('state').running) t += 90;
  const take = phone.request('take');
  assert.equal(take.durationMs, 10000);
  assert.deepEqual(take.cuts.map(c => c.id), ['wide','hands','kick','split','wide']);
});
