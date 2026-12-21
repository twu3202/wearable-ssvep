# Jam · Follow a player

[Download the single file](https://github.com/twu3202/wearable-ssvep/raw/refs/heads/master/docs/jam.html) · [Listen](../docs/media/jam.m4a) · [中文](JAM.zh-CN.md) · [iPhone + Rokid](../ios/README.md)

Start with a drummer playing alongside bass and electric piano. The player sets the beat. A separate four-choice input controls who joins or drops out. All sound is generated on the device running Jam.

## Try it

1. Open the downloaded HTML in a recent browser. Use **Play demo** to hear the count-in and a simulated 96 → 120 → 96 BPM performance. Try bringing the drums in. The [audio example](../docs/media/jam.m4a) was exported with a manual change to add drums in bar two.
2. Choose **Tap tempo** and keep tapping the button or Space on every quarter. Enter an approximate BPM if the tempo is far from 100. A hint near half or double the intended tempo can lead to the wrong pulse.
3. Choose **Microphone** with headphones on. Tap four isolated quarter notes on a rim or practice pad before playing a groove. Keep a clear pulse in the mic. Stop playing, let the backing drop out, then count in again. For a late headphone signal, try a small negative timing offset under **Inputs and timing**. Changing the offset never changes the estimated tempo.
4. Finish to download the beat list or a WAV of the accompaniment. The export uses each scheduled beat's timestamp, tempo and active parts. It includes the synthesized tail of the final started beat and omits microphone audio, demo count-in and pre-roll. Timing gaps are preserved. Finish before 64 bars or five minutes. Keep the tab visible. Moving it to the background ends the take.

Mic mode requires browser capture permission, a secure context and AudioWorklet. Local file viewers vary. If a browser blocks mic access from a file, try the [native iPhone host](../ios/README.md) or use localhost for development. From the repository root run `python3 -m http.server 8080 --bind 127.0.0.1 --directory docs` and open [Jam](http://127.0.0.1:8080/jam.html). Shut down with Ctrl+C. The iPhone host and single file do not need that server.

## What follows the musician

The [tracker](public/pulse.mjs) measures 5 ms RMS windows and updates a beat estimate from distinct attacks. A phase-locked loop corrects the timing and tempo separately. Prominent subdivisions narrow the acceptance window. Consecutive timing errors in the same direction speed up tempo correction.

The [scheduler](public/jam.mjs) waits for four accepted hits and books individual beats up to 85 ms ahead on the Web Audio clock. It can carry through an omitted cue. After 2.5 beats without a new accepted onset it stops booking notes, clears the pending change and waits for another count-in. An already scheduled note can ring out. A delayed callback skips expired beats.

This is a local rule-based accompanist. The [arrangement](public/live-sound.mjs) uses a repeating 4/4 progression of Dm9, G13, Cmaj9 and A9. Pitch stays fixed when tempo changes. It cannot yet hear chord changes, identify a song, infer a downbeat from an arbitrary mixed track or generate new arrangements from a model. Full-kit passages and audio leaking back into the mic can mislead the tracker.

## SSVEP control

**Deliberate selection.** Up toggles drums, left toggles bass, right toggles piano and down cancels a pending change or restores the previous mix. Jam admits a single pending change at the next unbooked downbeat. For integration, enable **External SSVEP control** before starting. This disables manual pads. A decoder embedded in the same page context can send the same v1 events as [Stage](README.md#event-contract). Use the real end time of each sample window on the phone clock.

```js
const api = window.WearableJam;
const take = api.current();
if (!take?.decoder || take.lastSeq !== -1) throw new Error('Start a fresh external take');
let seq = 0;
function onWindow(slot, confidence, atMs) {
  return api.submit({ version:1, run:take.run, seq:seq++, slot, confidence, atMs });
}
```

Send a later `null, 0` only for confirmed rest. A different direction, a lost packet or a low score does not release a selection. The prior Stage HTTP server and Python sender target fixed-tempo takes and do not drive this independent page.

## Development

```sh
npm ci --prefix stage
npm run pack --prefix stage
node --test stage/test/*.test.mjs
git diff --exit-code -- docs/jam.html docs/wearable-stage.html
```

The two HTML files are generated from source. Serve the bundled file or rebuild before assembling the iPhone workspace.
