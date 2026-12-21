# Wearable Stage

For live tempo following, see [Jam](JAM.md). This page covers the fixed-tempo console and camera cuts.

Control a camera cut or a backing part with one of four choices. The glasses draw four pads, an external decoder estimates the choice, and the host turns that choice into an action. The center of the view stays open for the kit or sheet music.

[Offline rehearsal](../docs/wearable-stage.html) · [Drum edit](../docs/media/drum-cuts.mp4) · [Ensemble audio](../docs/media/ensemble.m4a) · [Android display](../glasses/RokidSSVEPProbe/stage/) · [中文上手](README.zh-CN.md)

## First rehearsal

Download the [single HTML file](https://github.com/twu3202/wearable-ssvep/raw/refs/heads/master/docs/wearable-stage.html), save it with the `.html` extension and open it in a recent browser. For a quick listen, choose **Ensemble → Auto demo → Start take** at 100 BPM. The eight bars take 19.2 seconds. Keep the tab in the foreground. The page synthesizes audio locally and has no flashing stimuli. Both example files use synthetic inputs.

Switch to **Manual** to tap a pad or use the arrow keys. Finish the take and download it before opening another one. File previewers on some phones block scripts or downloads. A browser or an embedded WebView with JavaScript is required.

| Index | Slot | Nominal rate | Drum Director | Ensemble |
|---|---|---|---|---|
| 0 | ↑ `up` | 8 Hz | Hands | Drums on/off |
| 1 | ↓ `down` | 10 Hz | Kick pedal | Undo |
| 2 | ← `left` | 12 Hz | Wide | Bass on/off |
| 3 | → `right` | 14 Hz | Hands + pedal | Chords on/off |

The [shared layout](public/scenes.json) stores coordinates, phases in radians and actions in this order. The browser displays the nominal rates as labels only. The APK packages the same file at build time. Rebuild both after a mapping change.

### Drum Director

Start the cameras with a common time reference, align the three clips, then identify where the take began in those aligned files. The initial view is Wide. New selections mark changes on the host clock. Selecting the current view does nothing. JSON is the edit list and CSV is a compact timeline. The app captures neither video nor microphone audio.

With FFmpeg 8+, libx264 and ffprobe on PATH, run from the repository root. Here the take starts 1.5 seconds into all three clips. Omit the offset for clips starting exactly with the take.

```sh
node stage/render-cuts.mjs take.json wide.mp4 hands.mp4 kick.mp4 edit.mp4 --offset-ms 1500
```

All three local MP4 inputs must cover the take. Output is 1280 × 720 at 30 fps. A cut lands on the first frame at or after its timestamp. Split shows hands on the left and the pedal on the right. Audio follows Wide throughout, with silence if its audio ends early. The renderer refuses to overwrite an existing file. A take ends after two hours and supports 4,096 marks including the initial Wide.

### Ensemble

Play a live part over the four-bar Dm9 → G13 → Cmaj9 → A9 loop. Start with drums. Select **Bass** during the first bar and **Chords** during the second. To take over the drums yourself, select **Drums** to mute them. The backing plays on while you perform. The app does not listen for your tempo.

At 60–180 BPM a 4/4 bar lasts 4.0–1.33 seconds. The host books one change per bar and locks it 320 ms before the downbeat for Web Audio scheduling. Late choices move to the next available bar. The dashed border marks a queued change. **Undo** cancels a pending change first, otherwise restores the previous mix at the next available bar. The display's `+ Chords @ 3` acknowledges the choice for bar 3. The take ends at 64 bars or on Finish. WAV contains the synthesized backing for every bar that started, including the full last bar. It excludes unplayed future bars and live performances.

## Choose where to run the application

| Setup | Input and output | Connection |
|---|---|---|
| Downloaded HTML | Manual or simulated input, cut list or synthesized audio | Entirely offline |
| HTML inside a phone app | Same-page decoder callback, same local outputs | The embedding app supplies its own EEG transport |
| Node.js host | Browser controls or Python/HTTP decoder, saved takes, optional OBS | Loopback on the host |
| Android display | Static standalone preview, optional scene and feedback mirror, short optical bench trials | No connection by default. Mirroring tested with adb reverse |

### Phone callback

In the downloaded file choose **App decoder** and start a take. The embedding app can call these methods in the page's JavaScript context. No listener accepts commands from other pages. Pin the run once and use the actual end time of each decoded window. Start a new sender for each take.

```js
const api = window.WearableStage;
const take = api.current();   // null outside a running App decoder take
if (!take || take.lastSeq !== -1) throw new Error('Start a fresh App decoder take');
let seq = 0;
function onWindow(slot, confidence, endUnixMs) {
  return api.submit({ version:take.version, run:take.run, seq:seq++, slot,
    confidence, atMs:endUnixMs });
}
```

For a left choice, pass `"left"` and its confidence. Pass `null, 0` only on a later confirmed rest window. Both routes use [the same gate](public/session.mjs). The callback was exercised in Chromium. Device-specific BLE, native file saving, a phone-to-glasses radio link and background playback remain integration work.

### Host and Python decoder

From the repository root, with Node.js 22+ installed, run the following. There are no required npm dependencies for the default host.

```sh
node stage/server.mjs
```

Open [127.0.0.1:18765](http://127.0.0.1:18765). Choose **Decoder**, select a scene, start a take and run this in another terminal with Python 3.9+. The demo sends synthetic choices and releases. It refuses OBS and linked sessions. Finish in the browser to save the take.

```sh
python3 stage/decoder.py --demo
```

Use **one** sender per fresh take. The adapter forwards decisions and never reads EEG. A receiver with a Python callback can import it directly from the repository root.

```python
from stage.decoder import Stage

stage = Stage()  # called after Start take

def on_window(slot, confidence, window_end_ms):
    return stage.send(slot, confidence, at_ms=window_end_ms)
```

Alternatively pipe newline-delimited JSON to `python3 stage/decoder.py` with exactly `slot`, `confidence`, `atMs` per line. Python accepts indices 0–3 or slot names. The HTTP and phone protocols use names. Read each decision's `accepted` and `reason`. Transport failures end the Python sender without retrying an uncertain command.

### Event contract

1. Start a take in the UI. HTTP clients read `GET /v1/state` and pin `version` and `run`. The first ensemble bar starts 250 ms after Start. Discard windows ending before `startMs`.
2. Send `POST /v1/select` with JSON fields `version` (1), `run`, `seq` (increasing nonnegative integer), `slot`, `confidence` (0–1) and `atMs` (increasing integer Unix milliseconds on the host clock). Keep the acquisition timestamp when forwarding. Windows over 1 s old or more than 100 ms ahead are rejected.
3. A confidence of at least 0.8 admits one choice. The gate then holds until a later `slot: null` with `confidence: 0`. A release returns `accepted: false` and `reason: "released"`. Silence, low confidence and a different direction do not release a hold. Allow 500 ms between accepted actions. The thresholds are starting values for integration.
4. **Linked bench** also requires a heartbeat for the current run and an active trial on the display. A new trial invalidates earlier window endpoints. Heartbeats arrive about every 400 ms and expire after 900 ms. A stop can take up to that timeout to reach the host. This signal cannot establish light onset, prove physical interaction or synchronize EEG. **Decoder** works independently of the display, even if it disconnects.

Finish writes a JSON take under `takes/` in the launch directory or `--takes DIR`. It contains decisions or bar states and counters, without raw EEG. `GET /v1/take` exposes the last finished take until the next starts. Closing a browser tab alone leaves the host running. Use Finish and Ctrl+C to shut down. The server binds to loopback only. Use a trusted local host and avoid exposing or forwarding it over a network.

### Optional OBS switching

Create four OBS scenes named **Wide**, **Hands**, **Kick** and **Split**, and set up their sources in OBS. Enable Studio Mode and provide the WebSocket password via the `OBS_PASSWORD` environment variable in your shell. From the repository root run

```sh
npm ci --prefix stage --include=optional
node stage/server.mjs --obs preview
```

The adapter connects to `ws://127.0.0.1:4455`. Preview changes only the preview scene and requires Studio Mode. An optional `--names names.json` maps the four IDs to your scene names, for example `{"wide":"Kit","hands":"Sticks","kick":"Pedal","split":"Both"}`.

**`--obs program` directly changes the live program**, starting with Wide as soon as a drum take opens. Neither mode starts streaming or recording. The adapter retains only the newest unsent selection. Finishing a take cancels unsent work. An already sent request cannot be recalled. If OBS disconnects, local cuts continue and no command is retried. A cut list records intent, not confirmation that a scene reached the audience. Test with preview first.

## Android display

<p>
  <img src="../docs/images/stage-drums.png" width="36%" alt="Drum Director static Android preview with four solid pads">
  <img src="../docs/images/stage-ensemble.png" width="36%" alt="Ensemble static Android preview with four solid pads">
</p>

These are 480 × 640 Android emulator captures. The separate [Stage APK](../glasses/RokidSSVEPProbe/stage/) draws the four pads locally without camera, native inference, streaming audio or frame logs. It starts in steady preview. The original [camera and timing probe](../glasses/RokidSSVEPProbe/app/) remains a separate install.

```sh
cd glasses/RokidSSVEPProbe
gradle :stage:assembleDebug
adb install -r stage/build/outputs/apk/debug/stage-debug.apk
adb shell am start -n com.eegdrone.stage/.MainActivity --es scene ensemble
```

To mirror a running host in static mode, use the following and start a manual take in the browser.

```sh
adb reverse tcp:18765 tcp:18765
adb shell am start -n com.eegdrone.stage/.MainActivity --ei link 1
# After rehearsal
adb shell am start -n com.eegdrone.stage/.MainActivity --es scene drums
adb reverse --remove tcp:18765
```

Keep demonstrations static. See the [display guide](../glasses/RokidSSVEPProbe/stage/README.md) for the separate unworn optical bench procedure and limits. No remote command arms the waveform. The camera probe's historical timing observations do not validate this APK.

## Reproduce the checks

```sh
node --test stage/test/*.test.mjs
python3 -B -m unittest discover -s stage/test
npm ci --prefix stage
npm run pack --prefix stage
git diff --exit-code -- docs/wearable-stage.html
cd glasses/RokidSSVEPProbe
gradle :stage:testDebugUnitTest :app:testDebugUnitTest
```

The media integration test skips if compatible FFmpeg tools are missing. OBS tests use a simulated client. We exercised static preview, synthetic decisions, disconnect and recovery, and the 15 s stop on a headless Android emulator. These checks do not measure real glasses timing, battery drain, optical visibility, motion artifacts or EEG performance.
