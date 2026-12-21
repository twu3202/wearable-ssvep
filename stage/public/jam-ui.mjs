// SPDX-License-Identifier: Apache-2.0
import { Jam, demoCues } from './jam.mjs';
import { createLiveSound, renderLiveWav } from './live-sound.mjs';

const $ = id => document.getElementById(id);
const pads = [...document.querySelectorAll('[data-slot]')];
const words = [...document.querySelectorAll('[data-zh]')];
for (const el of words) el.dataset.en = el.textContent;
let zh = navigator.language.startsWith('zh');
const t = (en, cn) => zh ? cn : en;
const native = window.webkit?.messageHandlers?.jam;
let room, error = '', note = '', until = 0;
const nowMs = () => Math.round(performance.timeOrigin + performance.now());
const active = () => room?.jam.running;
const demo = () => $('source').value === 'demo';
const layers = ['kick', 'bass', 'keys'];

function guide() {
  $('hint').disabled = !!active() || demo();
  $('tap').hidden = $('source').value !== 'tap';
  $('tap').disabled = !active();
  $('guide').textContent = ({
    demo:t('Simulated player · 96 → 120 → 96 BPM. Change a part during the take.', '模拟领奏从 96 加速至 120，再回到 96 BPM。试着切换声部。'),
    tap:t('Start, then keep tapping quarter notes. Count four to bring the band in.', '开始后持续点按四分音符。数满四拍，乐队跟进。'),
    mic:t('Wear headphones. Count four isolated hits first, then play. Keep a clear quarter-note pulse.', '请戴耳机，先单独敲四拍再进鼓组。每拍保留一个清晰重音。'),
  })[$('source').value];
}
function translate() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  for (const el of words) el.textContent = zh ? el.dataset.zh : el.dataset.en;
  $('lang').textContent = t('中文','English');
  guide();
  draw();
}
function graph(events) {
  const samples = events.slice(-32).map(e => 60 / e.period);
  const min = Math.round(Math.min(...samples)), max = Math.round(Math.max(...samples));
  $('range').textContent = samples.length ? min + ' – ' + max + ' BPM' : '—';
  const mid = (min + max) / 2;
  const points = samples.map((bpm, i) => [i * 16 + 2, 54 - (bpm - mid) * 80 / Math.max(max - min, 28)]);
  const line = points.length ? 'M' + points.join(' L') : '';
  $('curve').setAttribute('d',line);
  $('shade').setAttribute('d',line ? line + ' V108 H2Z' : '');
}
function draw() {
  const live = !!active();
  const { jam, ctx, origin } = room ?? {};
  const at = ctx?.currentTime ?? 0;
  const state = jam?.snapshot(at);
  const playing = state?.state === 'live';
  const events = jam?.events ?? [];
  $('mode').textContent = !jam ? t('Ready', '准备就绪') : !live ? t('Finished', '已结束') :
    playing ? t('Following', '正在跟拍') : (jam.lost ? t('Count again', '重新数入') : t('Count in', '数入')) + ' · ' + state.count + ' / 4';
  const elapsed = live ? at - origin : room?.duration ?? 0;
  $('pos').textContent = t('Bar ', '小节 ') + (state?.bar || '–') + '  /  ' + Math.floor(elapsed / 60) + ':' +
    String(Math.floor(elapsed) % 60).padStart(2, '0');
  const last = events.at(-1);
  $('speed').textContent = state?.bpm || (!live && last ? Math.round(60/last.period) : '–');
  const dot = playing ? state.beat % 4 : live ? state.count - 1 : -1;
  [...$('beats').children].forEach((el,i) => el.classList.toggle('now',i === dot));
  [...$('chords').children].forEach((el,i) => el.classList.toggle('now',playing && (state.bar-1)%4===i));
  graph(events);
  $('msg').classList.toggle('problem',!!error);
  $('msg').textContent = error || (performance.now() < until ? note : '') ||
    (playing ? t('Following the player','速度跟随领奏') : live ? t('Give a steady pulse','保持稳定的四分音符') :
      last ? t('Accompaniment ready','伴奏已生成') : t('Bass + piano · You play drums', '贝斯与电钢琴 · 鼓留给你'));
  $('quality').textContent = events.length + t(' beats',' 拍');
  $('queue').textContent = state?.pending ? t('Queued · ', '已排队 · ') + $(state.pending).querySelector('span').textContent :
    $('decoder').checked ? 'SSVEP' : t('Manual','手动');
  for (const pad of pads) {
    pad.disabled = !live || jam.decoder;
    pad.classList.toggle('pending',state?.pending === pad.id);
    if (pad.id !== 'undo') pad.setAttribute('aria-pressed',!!((state?.mask ?? 6) & (1 << layers.indexOf(pad.id))));
  }
  $('go').textContent = live ? t('Finish','结束演奏') : demo() ? t('Play demo','播放演示') : t('Start listening','开始跟拍');
  document.body.classList.toggle('live',live);
  for (const key of ['source','offset','decoder']) $(key).disabled = live;
  $('json').disabled = $('wav').disabled = live || !events.length;
  $('tap').disabled = !live;
  $('local').textContent = t('Local audio · 4/4', '本机合成 · 4/4 拍');
}

function toggle(slot) {
  if (!active()) return;
  const r = room.jam.choice({run:room.jam.run,slot},nowMs(),true);
  note = r.accepted ? '' : r.reason === 'bar-booked' ? t('Undo the queued change first','请先撤销排队中的操作') :
    r.reason === 'last-bar' ? t('Final bar','最后一小节') : t('Nothing to undo','当前没有可撤销的变化');
  until = performance.now()+1500;
  draw();
}
function tap() {
  if (active() && room.source === 'tap') room.jam.pulse.tap(room.ctx.currentTime);
}
function snapshot(r) {
  const {run,bpm,bar,mask,state} = r.jam.snapshot(r.ctx.currentTime);
  native?.postMessage({kind:'snapshot',run,bpm,bar,mask,state});
}
function finish(message = '') {
  if (!room || room.finished) return;
  const r = room;
  r.finished = true;
  const { jam, ctx, stream, processor, sound } = r;
  jam.stop(ctx.currentTime);
  r.duration = ctx.currentTime-r.origin;
  clearInterval(r.timer);
  if (r.source === 'mic') native?.postMessage({kind:'stopMic',run:jam.run});
  stream?.getTracks().forEach(t => t.stop());
  processor?.disconnect();
  sound.stop();
  snapshot(r);
  void ctx.close();
  error = message;
  guide();
  draw();
}

// The capture graph has no audible output. Only 5 ms RMS windows cross
// the audio thread boundary. No microphone samples are included in export.
async function listen(r) {
  if (native) {
    native.postMessage({kind:'startMic',run:r.jam.run});
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !r.ctx.audioWorklet)
    throw new Error(t('Open in a secure browser with audio input, or try Tap tempo.', '请用支持麦克风的安全浏览器打开，或使用手动打拍。'));
  const stream = await navigator.mediaDevices.getUserMedia({audio:{
    channelCount:1, autoGainControl:false, echoCancellation:false, noiseSuppression:false,
  }});
  if (r !== room || !active()) {
    stream.getTracks().forEach(t => t.stop());
    return;
  }
  r.stream = stream;
  stream.getAudioTracks()[0].onended = () => {
    if (room === r) finish(t('Input disconnected','输入设备已断开'));
  };
  const source = `class Levels extends AudioWorkletProcessor {
    sum=0; n=0; frames=Math.round(sampleRate*.005);
    process(inputs) {
      const block=inputs[0][0];
      if(block) for(let i=0;i<block.length;i++){
        this.sum+=block[i]*block[i];
        if(++this.n===this.frames){
          this.port.postMessage([Math.sqrt(this.sum/this.frames), (currentFrame+i+1-this.n)/sampleRate]);
          this.n=this.sum=0;
        }
      }
      return true;
    }
  }
  registerProcessor('jam-rms',Levels);`;
  await r.ctx.audioWorklet.addModule('data:text/javascript;charset=utf-8,' + encodeURIComponent(source));
  if (r !== room || !active()) return;
  const node = r.processor = new AudioWorkletNode(r.ctx,'jam-rms');
  node.port.onmessage = ({data:[rms,at]}) => {
    if (r.jam.running && r.ctx.currentTime-at < 0.25) r.jam.pulse.level(rms,at);
  };
  r.ctx.createMediaStreamSource(stream).connect(node).connect(r.ctx.destination);
}
function step(r) {
  if (!active() || room !== r) return;
  const { jam, ctx, origin, cues } = r;
  const at = ctx.currentTime;
  if (at - origin >= 300) return finish();
  if (cues) {
    // Four quiet clicks make the demo count-in audible. Never feed these
    // clicks to the tracker, export or microphone path.
    while (r.click < 4 && at + 0.1 >= origin + cues[r.click]) {
      const time = origin + cues[r.click++];
      if (time < at) continue;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = r.click === 1 ? 1160 : 880;
      gain.gain.setValueAtTime(0.08, time);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
      osc.connect(gain).connect(ctx.destination);
      osc.start(time);
      osc.stop(time + 0.06);
    }
    while (r.i < cues.length && at >= origin+cues[r.i]) jam.pulse.tap(origin+cues[r.i++]);
    if (at - origin > cues.at(-1) + 1.2) return finish();
    if (jam.events.at(-1)?.beat >= 31) {
      const last = jam.events.at(-1);
      if (at >= last.at+last.period+0.09) finish();
      else draw();
      return;
    }
  }
  const event = jam.tick(at);
  if (!jam.running) return finish();
  if (event) r.sound.schedule(event);
  if (at >= r.refresh) {
    draw();
    r.refresh = at + 0.065;
  }
  if (native && at >= r.sendAt) {
    snapshot(r);
    r.sendAt = at + 1;
  }
}

async function start() {
  error = note = '';
  const bpm = demo() ? 96 : +$('hint').value;
  if (!$('offset').reportValidity() || (!demo() && !$('hint').reportValidity()) || !bpm) return;
  const ctx = new AudioContext({latencyHint:'interactive'});
  const source = $('source').value;
  const jam = new Jam({run:crypto.randomUUID(), startMs:nowMs(), bpm,
    decoder:$('decoder').checked, offsetMs:+$('offset').value});
  const r = room = { jam, ctx, source, sound:createLiveSound(ctx), refresh:0, sendAt:0,
    cues:demo() ? demoCues() : null, i:0, click:0, origin:ctx.currentTime };
  guide();
  draw();
  try {
    await ctx.resume();
    if (room !== r || !active()) return;
    if (source === 'mic') await listen(r);
    if (room !== r || !active()) return;
    r.origin = ctx.currentTime;
    r.timer = setInterval(() => step(r), 18);
    step(r);
  } catch (err) {
    if (r === room) finish(err.message);
  }
}

window.WearableJam = Object.freeze({
  current() {
    if (!active()) return null;
    const {run,startMs,lastSeq,decoder} = room.jam;
    return {version:1, run, startMs, lastSeq, decoder};
  },
  submit(event) { return active() ? room.jam.choice(event, nowMs()) : {accepted:false,reason:'stopped'}; },
  levels(run, levels, ageMs) {
    if (!native || !active() || room.source !== 'mic' || room.jam.run !== run || ageMs > 250 || ageMs < 0) return;
    const time = room.ctx.currentTime-ageMs/1000;
    levels.forEach((level,i) => room.jam.pulse.level(level, time+i*0.005));
  },
  microphoneError(run, message) { if (active() && room.jam.run === run) finish(message); },
  stop() { finish(); },
});
function save(wav) {
  const { events, skipped, run } = room.jam;
  const beats = events.map(e => ({ ...e, at:e.at-events[0].at }));
  const data = wav ? renderLiveWav(beats) : JSON.stringify({version:1,scene:'jam',run,
    source:room.source, skipped, beats},null,2);
  const link = document.createElement('a');
  link.download = 'jam-' + run.slice(0,8) + (wav ? '.wav' : '.json');
  link.href = URL.createObjectURL(new Blob([data], {type:wav?'audio/wav':'application/json'}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),30000);
}

$('source').onchange = () => { guide(); draw(); };
$('lang').onclick = () => { zh = !zh; translate(); };
$('tap').onpointerdown = e => { e.preventDefault(); tap(); };
$('tap').onclick = e => { if (e.detail === 0) tap(); };
$('go').onclick = () => active() ? finish() : start().catch(e => { error=e.message; draw(); });
$('json').onclick = () => save(false);
$('wav').onclick = () => save(true);
for (const pad of pads) pad.onclick = () => toggle(pad.dataset.slot);
window.addEventListener('keydown', e => {
  if (!active() || e.repeat || e.altKey || e.metaKey || e.ctrlKey || e.target.matches('input,select')) return;
  if (e.code==='Space' && room.source==='tap') { e.preventDefault(); tap(); }
  if (!room.jam.decoder && ['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(e.key)) {
    e.preventDefault();
    toggle(e.key.slice(5).toLowerCase());
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); });
window.addEventListener('pagehide', () => finish());
translate();
