// SPDX-License-Identifier: Apache-2.0
import config from './scenes.json' with { type: 'json' };
import { Portable } from './portable.mjs';
import { createPlayer, renderWav } from './band.mjs';

const offline = document.documentElement.hasAttribute('data-offline');
const clock = () => Math.round(performance.timeOrigin + performance.now());
const local = offline ? new Portable(config, clock) : null;
const $ = id => document.getElementById(id);
const player = createPlayer();
let zh = navigator.language.startsWith('zh');
let scene = 'drums', state, busy = false, connected = false, notice = '';
let sound = false, scheduled = -1, historyKey, requestNumber = 0;
const waiting = [];
const t = (en, cn) => zh ? cn : en;
const band = () => scene === 'ensemble';
const padNames = { hands:'手部', kick:'脚部', wide:'全景', split:'分屏', undo:'撤销', bass:'贝斯', keys:'和弦' };
const label = id => t(config.scenes[scene].actions.find(a => a.id === id).label,
  band() && id === 'kick' ? '鼓' : padNames[id]);
const pad2 = n => String(n).padStart(2, '0');
const time = ms => pad2(Math.floor(ms / 60000)) + ':' + pad2(Math.floor(ms / 1000) % 60) + '.' + Math.floor(ms / 100) % 10;
const pads = config.pads.map(({ slot, hz }) => {
  const button = document.createElement('button');
  button.className = 'pad';
  button.dataset.slot = slot;
  button.innerHTML = '<i class="lit"></i><b></b><span>' + hz + ' Hz</span>';
  button.onclick = () => choose(slot);
  $('board').append(button);
  return button;
});
if (offline) {
  window.WearableStage = local.api;
  $('input').options[1].value = 'demo';
  $('input').options[2].value = 'decoder';
}

function language() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  $('language').textContent = t('中文', 'English');
  $('drums').textContent = t('Drum Director', '鼓手切镜');
  $('ensemble').textContent = t('Ensemble', '音乐合奏');
  $('inputLabel').textContent = t('Control', '输入');
  const names = [t('Manual', '手动排练'), t('Decoder', '解码器'), t('Linked bench', '台架联动')];
  if (offline) names.splice(1, 2, t('Auto demo', '自动演示'), t('App decoder', '应用内解码器'));
  [...$('input').options].forEach((o, i) => { o.textContent = names[i]; });
  $('sound').textContent = t('Enable audio', '开启声音');
  $('footer').textContent = t('Static controls · No flashing on this page', '静态控制台 · 本页面不频闪');
}
function log(key, rows) {
  if (historyKey === key) return;
  historyKey = key;
  $('history').replaceChildren(...rows.map(([name, value, active]) => {
    const li = document.createElement('li');
    const detail = document.createElement('small');
    const title = document.createElement('strong');
    if (active) li.className = 'now';
    title.textContent = name;
    detail.textContent = value;
    li.append(title, detail);
    return li;
  }));
}
function draw() {
  const live = !!state?.running;
  const take = state?.run !== 'idle' && state?.scene === scene ? state : null;
  const input = $('input').value;
  const actions = config.scenes[scene].actions;
  const audio = take?.audio?.[0];
  const layers = audio?.layers ?? ['kick'];
  const current = take?.recent.at(-1).id ?? 'wide';
  const queued = take?.pending;
  const editable = connected && live && input === 'manual' && !busy;
  const elapsed = take?.durationMs ?? 0;
  document.body.classList.toggle('live', live);
  for (const tab of ['drums', 'ensemble']) {
    $(tab).setAttribute('aria-pressed', tab === scene);
    $(tab).disabled = live || busy;
  }
  $('link').textContent = offline ? t('Offline', '离线') : !connected ? t('No host', '主机离线')
    : t('Local host', '本机连接');
  $('mode').textContent = live ? t('Recording choices', '记录选择中') : take ? t('Take finished', '已结束') : t('Rehearsal', '排练');
  $('clock').textContent = time(elapsed);
  $('source').textContent = band() ? '4/4  ·  ' + (take?.bpm ?? $('bpm').value) + ' BPM' :
    (!state?.output || state.output === 'Offline cuts' ? t('Cut list', '切镜清单') : state.output);
  $('guide').textContent = input === 'manual' ? t('Tap or use ↑ ↓ ← →', '点按或使用 ↑ ↓ ← →') :
    input === 'demo' ? t('Simulated choices', '模拟选择') :
    offline ? t('App decoder', '应用内解码器') : t('Glasses · ', '眼镜 · ') + (state?.link ?? 'offline');
  $('tempo').hidden = !band();
  $('input').disabled = $('bpm').disabled = live || busy;
  $('transport').disabled = !connected || busy;
  $('transport').textContent = live ? t('Finish take', '结束排练') : t('Start take', '开始排练');
  $('media').textContent = band() ? 'WAV ↓' : 'CSV ↓';
  $('json').disabled = !take || live || !connected || busy;
  $('media').disabled = $('json').disabled || (band() && elapsed === 0);
  $('sound').hidden = !live || !band() || sound;
  $('beats').hidden = !band();
  pads.forEach((button, i) => {
    const id = actions[i].id;
    button.disabled = !editable;
    button.querySelector('b').textContent = label(id);
    button.classList.toggle('selected', band() ? layers.includes(id) : id === current);
    button.classList.toggle('queued', queued === id);
  });
  const key = [zh, scene, take?.run, take?.revision, take?.bar, queued, live].join('/');
  if (band()) {
    const bar = (take?.bar ?? 0) + 1;
    $('readout').textContent = t('BAR ', '小节 ') + pad2(bar) + ' / 64';
    const beat = Math.floor((elapsed % (take?.barMs ?? 1)) * 4 / (take?.barMs ?? 1));
    $('focus').textContent = ['Dm9', 'G13', 'Cmaj9', 'A9'][(bar - 1) % 4];
    [...$('beats').children].forEach((el, i) => el.classList.toggle('on', live && beat === i));
    $('logtitle').textContent = t('In the mix', '当前声部');
    $('count').textContent = layers.length + ' / 3';
    log(key, ['kick', 'bass', 'keys'].map(id => [label(id),
      layers.includes(id) ? t('Playing', '开启') : t('Muted', '静音'), layers.includes(id)]));
    $('hint').textContent = t('Each choice toggles a layer at the next open bar. Undo cancels a queue or restores the previous mix.',
      '选择声部后在下个可用小节切换。撤销会取消排队中的操作，或恢复上一次编配。');
  } else {
    $('readout').textContent = t('CAMERA', '当前镜头');
    $('focus').textContent = label(current);
    $('logtitle').textContent = t('Recent shots', '最近镜头');
    $('count').textContent = (take?.accepted ?? 0) + t(take?.accepted === 1 ? ' cut' : ' cuts', ' 次切换');
    log(key, (take?.recent ?? [{id:'wide',atMs:0}]).slice(-3).reverse()
      .map(({ id, atMs }, i) => [label(id), time(atMs), i === 0]));
    $('hint').textContent = t('Start wide. Mark the hands, kick or split view as you play. Export JSON for the three-camera renderer.',
      '从全景开始，演奏中标记手部、脚部或分屏。导出 JSON 后可合成三机位视频。');
  }
  let info;
  if (!live && take) info = t('Download this take before starting another.', '开始下一次排练前可先下载本次记录。');
  else if (input === 'linked' && (!live || state.link !== 'bench'))
    info = t('Waiting for an active bench display. Preview cannot send choices.', '等待台架显示激活。静态预览时不接受选择。');
  else if (queued) info = t('Queued for bar ', '已排到第 ') + (take.pendingBar + 1) + t(' · ', ' 小节 · ') + label(queued);
  else if (input === 'demo') info = t('A short rehearsal driven by simulated choices.', '自动播放一段使用模拟选择的排练。');
  else if (input === 'decoder' && offline) info = t('For an embedded app calling WearableStage.submit().', '由集成此页面的应用调用 WearableStage.submit()。');
  else if (live && input !== 'manual') info = t('Awaiting decoder · ', '等待解码 · ') + state.feedback;
  else if (band()) info = t('Start with drums. Bring in bass, then add chords one bar later.', '鼓先入场。先加贝斯，下一小节再叠加和弦。');
  else info = t('Choose a pad to mark a cut. Only the selection and time are recorded.', '点按方块标记切镜，只记录选择和时间。');
  const error = !connected ? t('Waiting for local host…', '等待本地主机连接…') :
    state?.fileError ? t('Save failed. Download JSON now.', '保存失败，请立即下载 JSON。') : notice;
  $('info').classList.toggle('error', !!error);
  $('info').textContent = error || info;
  $('quality').textContent = input === 'manual' ? t('Manual rehearsal', '手动排练') :
    (take?.accepted ?? 0) + t(' accepted · ', ' 接受 · ') + (take?.rejected ?? 0) + t(' rejected', ' 拒绝') +
      (take?.lastReason ? ' / ' + take.lastReason : '');
}

function silence() {
  player.stop();
  sound = false;
  scheduled = -1;
}
function update(next, latency = 0) {
  connected = true;
  const changed = next.run !== state?.run;
  if (sound && (!next.running || !busy && changed)) silence();
  state = next;
  if (next.run !== 'idle' && (changed || next.running)) {
    scene = next.scene;
    $('input').value = next.input;
    $('bpm').value = next.bpm;
  }
  if (sound && next.running && band()) {
    const received = performance.now();
    for (const part of next.audio) {
      if (part.bar <= scheduled) continue;
      const delayMs = part.atMs - next.nowMs - latency / 2 - (performance.now() - received);
      player.schedule({ ...part, bpm: next.bpm, delayMs });
      scheduled = part.bar;
    }
  }
  draw();
}

async function request(route, data) {
  if (offline) return local.request(route, data);
  const response = await fetch('/v1/' + route, { signal: AbortSignal.timeout(2000),
    ...(data && { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data) }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
async function poll() {
  if (!busy) {
    const number = ++requestNumber;
    const start = performance.now();
    try {
      const next = await request('state');
      if (number === requestNumber) update(next, performance.now() - start);
    } catch {
      if (number === requestNumber) {
        connected = false;
        silence();
        draw();
      }
    }
  }
  setTimeout(poll, state?.running ? 90 : 450);
}
async function operate(fn, choice = false) {
  // A key can arrive before the preceding HTTP reply. Serialize short bursts
  // without delaying a choice across a take boundary or a stalled connection.
  if (busy) {
    if (choice && waiting.length < 4) waiting.push({ fn, run: state.run, at: clock() });
    return;
  }
  busy = true;
  requestNumber++;
  notice = '';
  $('transport').disabled = true;
  try {
    await fn();
    while (waiting.length) {
      const next = waiting.shift();
      if (state.running && state.run === next.run && clock() - next.at < 500) await next.fn();
    }
  }
  catch (error) { notice = error.message; }
  finally { waiting.length = 0; busy = false; draw(); }
}
function choose(slot) {
  if (pads[0].disabled) return;
  return operate(async () => {
    const result = await request('manual', { run:state.run, slot });
    if (!result.accepted) {
      const reasons = {
        'bar-booked': t('One change per bar. Undo to replace it.', '每小节只排一次。可先撤销再重选。'),
        'nothing-to-undo': t('No changes to undo.', '暂无可撤销的操作。'),
        'unchanged': t('That camera is already selected.', '已经是该机位。'),
      };
      notice = reasons[result.reason] ?? result.reason;
    }
    update(result.state);
  }, true);
}
$('transport').onclick = () => operate(async () => {
  if (state.running) {
    update(await request('stop', { run: state.run }));
    return;
  }
  const bpm = band() ? Number($('bpm').value) : 100;
  if (band()) {
    if (!$('bpm').reportValidity() || !bpm) throw new Error(t('Choose 60–180 BPM.', '请选择 60–180 BPM。'));
    await player.resume();
    sound = true;
  }
  try { update(await request('start', { scene, bpm, input:$('input').value })); }
  catch (error) { silence(); throw error; }
});
$('sound').onclick = () => operate(async () => {
  await player.resume();
  sound = true;
  update(await request('state'));
});
for (const tab of ['drums', 'ensemble']) $(tab).onclick = () => { scene = tab; notice = ''; draw(); };
$('language').onclick = () => { zh = !zh; language(); notice = ''; draw(); };
$('input').onchange = () => { notice = ''; draw(); };
$('bpm').oninput = draw;
window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.matches('input,select') || pads[0].disabled) return;
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) {
    event.preventDefault();
    choose(event.key.slice(5).toLowerCase());
  }
});
function download(ext, type, bytes) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = scene + '-' + state.startMs + '.' + ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
for (const id of ['json', 'media']) $(id).onclick = () => operate(async () => {
  const take = await request('take');
  if (take.run !== state.run) throw new Error(t('Take has changed.', '场次已变更。'));
  if (id === 'json') download('json', 'application/json', JSON.stringify(take, null, 2));
  else if (band()) download('wav', 'audio/wav', renderWav(take.bars, take.bpm));
  else download('csv', 'text/csv', 'at_ms,camera\n' + take.cuts.map(c => c.atMs + ',' + c.id + '\n').join(''));
});
language();
draw();
poll();
