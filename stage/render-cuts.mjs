// SPDX-License-Identifier: Apache-2.0
// Offline, synchronized local MP4 inputs. Requires FFmpeg 8+ (libx264) and ffprobe on PATH.
import { spawnSync } from 'node:child_process';
import { linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const cameras = ['wide', 'hands', 'kick'];
const fps = 30;
const frameAt = ms => Math.ceil(ms * fps / 1000);
const seconds = ms => (ms / 1000).toFixed(6);
const usage = 'Usage: node stage/render-cuts.mjs TAKE.json WIDE.mp4 HANDS.mp4 KICK.mp4 OUT.mp4 [--offset-ms N]';

export function planTake(take) {
  const { version, scene, durationMs, cuts } = take ?? {};
  if (version !== 1 || scene !== 'drums' || !Array.isArray(cuts) ||
      !Number.isFinite(durationMs) || durationMs <= 0 || !Number.isSafeInteger(frameAt(durationMs))) {
    throw new Error('Expected a v1 drums take with positive durationMs and a cuts array');
  }
  // Changes take effect on the first frame at or after the mark. The last
  // change in a single frame wins, including a manual override at time zero.
  const frames = frameAt(durationMs);
  const switches = new Map([[0, 'wide']]);
  let previous = 0;
  for (const [index, cut] of cuts.entries()) {
    const { atMs, id } = cut ?? {};
    if (!Number.isFinite(atMs) || atMs < previous || atMs >= durationMs ||
        !(cameras.includes(id) || id === 'split')) {
      throw new Error(`Invalid cuts[${index}]: expected wide/hands/kick/split and ordered 0 <= atMs < durationMs`);
    }
    previous = atMs;
    const frame = frameAt(atMs);
    if (frame < frames) switches.set(frame, id);
  }
  return { durationMs, frames, switches: [...switches] };
}

function run(tool, args) {
  const { status, error, stderr, stdout } = spawnSync(tool, ['-v', 'error', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`${tool}: ${stderr.trim() || 'failed'}`);
  return stdout;
}

function probe(file) {
  if (!statSync(file).isFile()) throw new Error(`Expected a regular file: ${file}`);
  const { streams } = JSON.parse(run('ffprobe', [
    '-f', 'mov', '-show_entries', 'stream=codec_type,duration,nb_frames:stream_disposition=attached_pic',
    '-of', 'json', file,
  ]));
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition.attached_pic);
  if (!video || !(Number(video.duration) > 0)) throw new Error(`Missing video or unknown duration: ${file}`);
  return { video, audio: streams.some(s => s.codec_type === 'audio') };
}

function graph({ frames, switches }, skipMs) {
  const views = [...new Set(switches.map(([, id]) => id))];
  const filters = [];
  function camera(id, width, label) {
    filters.push(`[${cameras.indexOf(id)}:V:0]setpts=PTS-${seconds(skipMs)}/TB,` +
      `fps=${fps}:start_time=0:round=up,trim=end_frame=${frames},` +
      `scale=${width}:720:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,` +
      `pad=${width}:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p[${label}]`);
  }
  for (const id of views) {
    if (id === 'split') {
      camera('hands', 640, 'left');
      camera('kick', 640, 'right');
      filters.push('[left][right]hstack[split]');
    } else camera(id, 1280, id);
  }
  if (views.length === 1) filters.push(`[${views[0]}]null[out]`);
  else {
    // Send the next selection downstream of the selector on the preceding
    // frame. Half-frame margins avoid rounding a command past its target.
    const commands = switches.slice(1).map(([frame, id]) =>
      `${(Math.max(0, frame - 1.5) / fps).toFixed(6)} streamselect map ${views.indexOf(id)}`);
    filters.push(views.map(id => `[${id}]`).join('') +
      `streamselect=inputs=${views.length}:map=0,sendcmd=c='${commands.join(';')}'[out]`);
  }
  return filters.join(';\n');
}

export function render(argv) {
  const args = [...argv];
  let offsetMs = 0;
  const flag = args.indexOf('--offset-ms');
  if (flag !== -1) {
    const [, value] = args.splice(flag, 2);
    if (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(+value)) throw new Error(usage);
    offsetMs = +value;
  }
  if (args.length !== 5 || args.some(arg => arg.startsWith('--'))) throw new Error(usage);
  const [file, wide, hands, kick, output] = args.map(arg => resolve(arg));
  if (!/\.mp4$/i.test(output)) throw new Error('Output must end in .mp4');
  if (lstatSync(output, { throwIfNoEntry: false })) throw new Error(`Output already exists: ${output}`);
  const plan = planTake(JSON.parse(readFileSync(file, 'utf8')));
  const inputs = [wide, hands, kick];
  const sources = inputs.map(probe);
  for (const [i, source] of sources.entries()) {
    if (source.video.duration * 1000 + 0.001 < offsetMs + plan.durationMs) {
      throw new Error(`${cameras[i]} video is too short for this offset and take`);
    }
  }

  // Leave a little pre-roll so an offset between frames retains the current frame.
  const seekMs = Math.max(0, offsetMs - 1000);
  const skipMs = offsetMs - seekMs;
  const duration = seconds(plan.durationMs);
  const audio = sources[0].audio ? [
    '-map', '0:a:0', '-af', `asetpts=PTS-${seconds(skipMs)}/TB,aresample=48000:first_pts=0,apad,atrim=end=${duration}`,
    '-c:a', 'aac', '-b:a', '192k',
  ] : ['-an'];

  const temp = mkdtempSync(join(dirname(output), '.stage-'));
  try {
    const script = join(temp, 'graph.txt');
    const result = join(temp, 'render.mp4');
    writeFileSync(script, graph(plan, skipMs));
    run('ffmpeg', ['-nostdin', '-n', '-xerror',
      ...inputs.flatMap(input => ['-ss', seconds(seekMs), '-f', 'mov', '-i', input]),
      '-/filter_complex', script, '-map', '[out]', ...audio,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-movflags', '+faststart', result]);
    const rendered = probe(result);
    if (Number(rendered.video.nb_frames) !== plan.frames || rendered.audio !== sources[0].audio) {
      throw new Error('Incomplete render: check source frame timestamps and wide audio');
    }
    linkSync(result, output); // Atomic publication, even if another writer won the race.
    return output;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(render(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
