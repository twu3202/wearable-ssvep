// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { planTake, render } from '../render-cuts.mjs';

const take = { version: 1, scene: 'drums', durationMs: 2000, cuts: [] };
const cut = (atMs, id) => ({ atMs, id });

test('an unmarked take starts wide, cuts round forward and the final shot holds', () => {
  assert.deepEqual(planTake(take).switches, [[0, 'wide']]);
  const plan = planTake({ ...take, durationMs: 2001, cuts: [
    cut(1321, 'hands'), cut(1322, 'kick'), cut(1999, 'split'),
  ] });
  assert.equal(plan.frames, 61);
  assert.deepEqual(plan.switches, [[0, 'wide'], [40, 'kick'], [60, 'split']]);
  assert.deepEqual(planTake({ ...take, cuts: [cut(0, 'hands'), cut(1999, 'kick')] }).switches,
    [[0, 'hands']]);
});

test('invalid take headers, timestamps and view names are rejected', () => {
  for (const change of [{ version: 2 }, { scene: 'other' }, { durationMs: 0 }, { durationMs: Infinity },
    { durationMs: '1' }, { cuts: null }]) assert.throws(() => planTake({ ...take, ...change }));
  for (const cuts of [[null], [cut(0, 'unknown')], [cut(-1, 'wide')], [cut('10', 'kick')],
    [cut(NaN, 'wide')], [cut(2000, 'split')], [cut(500, 'kick'), cut(499, 'hands')]]) {
    assert.throws(() => planTake({ ...take, cuts }), /Invalid cuts/);
  }
  for (const bad of ['-1', 'NaN', '', '1x']) {
    assert.throws(() => render(['a', 'b', 'c', 'd', 'out.mp4', '--offset-ms', bad]), /Usage/);
  }
});

const supports = (...args) => spawnSync('ffmpeg', ['-hide_banner', ...args], { encoding: 'utf8' }).stdout ?? '';
const hasMediaTools = spawnSync('ffprobe', ['-version']).status === 0 &&
  supports('-h', 'filter=scale').includes('reset_sar') && supports('-encoders').includes('libx264 ');
test('CLI switches synchronized cameras and preserves the wide audio timeline', t => {
  if (!hasMediaTools) return t.skip('Requires FFmpeg 8+ with libx264 and ffprobe');
  const dir = mkdtempSync(join(tmpdir(), 'drum cuts '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [file, wide, hands, kick, output, silent] =
    ['take.json', 'wide.mp4', "hands's.mp4", 'kick.mp4', 'out.mp4', 'silent.mp4'].map(f => join(dir, f));
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args]);
  const source = (path, video, ...extra) =>
    ffmpeg('-f', 'lavfi', '-i', video, ...extra, '-c:v', 'libx264', '-preset', 'ultrafast', path);
  source(wide, "color=black:s=160x90:r=30:d=4,drawbox=color=red:t=fill:enable='gte(t,1.5)'",
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2.5', '-c:a', 'aac');
  source(hands, 'color=lime:s=320x180:r=25:d=4');
  source(kick, 'color=blue:s=128x72:r=60:d=4');
  writeFileSync(file, JSON.stringify({ ...take, cuts: [
    cut(200, 'hands'), cut(600, 'kick'), cut(1000, 'split'), cut(1700, 'wide'),
  ] }));
  const args = [file, wide, hands, kick, output, '--offset-ms', '1500'];
  execFileSync(process.execPath, [fileURLToPath(new URL('../render-cuts.mjs', import.meta.url)), ...args]);
  const streams = path => JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_streams', '-of', 'json', path,
  ])).streams;
  const [video, audio] = streams(output);
  assert.deepEqual([video.codec_name, video.width, video.height, +video.nb_frames], ['h264', 1280, 720, 60]);
  assert.equal(audio.codec_name, 'aac');
  assert.ok(Math.abs(+audio.duration - 2) < 0.03);
  // Reduce each decoded frame to two pixels near the middle of each half.
  const pixels = ffmpeg('-i', output, '-vf', 'crop=1280:8:0:356,format=rgb24,scale=2:1:flags=neighbor',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-');
  for (let frame = 0; frame < 60; frame++) {
    const pair = frame < 6 ? 'rr' : frame < 18 ? 'gg' : frame < 30 ? 'bb' : frame < 51 ? 'gb' : 'rr';
    for (let side = 0; side < 2; side++) {
      const index = 6 * frame + 3 * side + 'rgb'.indexOf(pair[side]);
      assert.ok(pixels[index] > 210, `frame ${frame}, side ${side} expected ${pair[side]}`);
    }
  }
  const samples = ffmpeg('-i', output, '-map', '0:a:0', '-ar', '8000', '-f', 's16le', '-');
  assert.ok(samples.subarray(1000, 15000).some(x => x !== 0));
  assert.ok(samples.subarray(19000).every(x => x === 0));
  const original = readFileSync(output);
  assert.throws(() => render(args), /already exists/);
  assert.deepEqual(readFileSync(output), original);
  assert.throws(() => render([file, wide, hands, kick, silent, '--offset-ms', '2100']), /too short/);
  writeFileSync(file, JSON.stringify({ ...take, durationMs: 201 }));
  render([file, hands, wide, kick, silent]);
  const silentStreams = streams(silent);
  assert.equal(silentStreams.length, 1);
  assert.equal(+silentStreams[0].nb_frames, 7);
});
