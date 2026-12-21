# Wearable SSVEP

**Four choices for a musician with both hands busy.** Wearable SSVEP pairs solid green targets on optical see-through glasses with a small application layer for decoded EEG choices. Try directing a drum video or arranging a backing track. Both work with simulated input before you connect any hardware.

[简体中文](README.zh-CN.md) · [Download offline rehearsal](https://github.com/twu3202/wearable-ssvep/raw/refs/heads/master/docs/wearable-stage.html) · [Stage guide](stage/) · [Glasses APK source](glasses/RokidSSVEPProbe/stage/) · [Display probe](docs/INSTALL.md)

## New · Play with a band that follows your beat

**[Download Jam](https://github.com/twu3202/wearable-ssvep/raw/refs/heads/master/docs/jam.html)** · [Hear the tempo change](docs/media/jam.m4a) · [Player guide](stage/JAM.md) · [iPhone + Rokid build](ios/README.md)

Open the saved page and play the 96 → 120 → 96 BPM demo. To lead the band yourself, wear headphones, select **Microphone** and play four separate hits before starting a groove. Bass and electric piano follow beat by beat. Tap tempo also works. External choices can change the mix on the next available downbeat.

![Jam showing tempo, chords and part changes in the offline demo.](docs/images/jam-console.png)

*The demo uses simulated beats and manual controls.* Jam plays a fixed chord loop. Dense drum patterns and speaker bleed can disrupt tracking.

The optional iPhone workspace bundles Jam and a glasses app. The phone plays the music. The glasses display the current bar, BPM and enabled parts, then send a receipt. Both targets compile and their application messages agree in offline tests. Physical wireless delivery and live EEG remain unverified. This HUD shows steady pads only.

## Fixed-tempo rehearsal and camera cuts

Open [wearable-stage.html](docs/wearable-stage.html) for the original fixed-tempo arranger and cut recorder. The table and Node.js bridge below apply to that version. [View the console](docs/images/stage-console.png)

| Application | ↑ | ↓ | ← | → | Output |
|---|---|---|---|---|---|
| [Drum Director](stage/README.md#drum-director) | Hands | Kick pedal | Wide | Split | [Synthetic three-camera edit](docs/media/drum-cuts.mp4) · JSON, CSV, optional OBS |
| [Ensemble](stage/README.md#ensemble) | Drums | Undo | Bass | Chords | [Listen to eight bars](docs/media/ensemble.m4a) · WAV and arrangement JSON |

**How the handoff works.** The [lightweight Android display](glasses/RokidSSVEPProbe/stage/) draws the pads and feedback. The [phone callback](stage/README.md#phone-callback) or [local bridge](stage/README.md#host-and-python-decoder) receives a choice, confidence and window timestamp from your decoder. It checks freshness and waits for a confirmed rest between actions. The host can cut immediately or schedule a musical change at a bar boundary. Camera models and audio synthesis stay off the glasses.

To try the bridge, run `node stage/server.mjs` with Node.js 22+, open [the local console](http://127.0.0.1:18765), select **Decoder** and start a take. In another terminal run `python3 stage/decoder.py --demo`. The host saves a JSON file when you finish.

**Validation.** Browser playback, export and simulated decoder input were tested locally. We tested display feedback and disconnect recovery on a 480 × 640 Android emulator over adb reverse. Real Rokid light output, wireless phone integration, live EEG decoding and physical OBS switching are still unverified for Stage. The original timing and camera probe is a separate APK.

## Drone control concept

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/drone-still.jpg">
  <img src="docs/images/drone-waveguide.gif" width="100%" alt="A camera drone hovers in a neighborhood park. Four separate solid green squares sit above, below, left and right of it. The aircraft stays clear.">
</picture>

*Hands-free control concept · [Still image](docs/images/drone-still.jpg).* Four green pads sit **around one drone**. The slow highlights illustrate the four choices on an AI-generated park scene. They do not reproduce SSVEP flicker or show a decoded command.

Imagine watching a drone directly through the glasses. To request a move to the right, look at the **right-hand square**. The other three squares mean left, up and down in the viewer’s frame of reference. The center stays clear so you can see the aircraft and its rotors.

In an experiment, each square would have a distinct brightness pattern. Periodic visual stimulation evokes a **steady-state visual evoked potential (SSVEP)**. An external EEG decoder would use that response to infer the attended direction. A crucial fifth outcome is **no command**. Looking at the drone or scanning the scene should leave it alone.

**Available today** · The display probe renders fixed targets, logs frame intervals and can locate faces. The [four-pad preview](docs/SESSIONS.md#preview-four-directional-pads) draws a steady layout at fixed display coordinates. It has no drone tracking, EEG decoder or flight link.

## Try the display probe’s still preview

Build from this revision with **JDK 17**, **Android SDK 34** and a local Gradle installation. We used Gradle 9.6.1. See [installation](docs/INSTALL.md) for the SDK setup and the optional phone route.

```sh
cd glasses/RokidSSVEPProbe
gradle :app:assembleDebug :app:testDebugUnitTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.eegdrone.ssvepprobe/.MainActivity --es wave preview --ei seconds 10
```

Expect two stationary green outlines in the center band, with no camera request, modulation or startup flash. They appear at fixed coordinates even if there is nothing on the table. The launcher also opens this preview. **Older builds can flash at launch.** Check for version `1.1-dev` (code 2) before wearing the glasses.

> **Flashing light warning.** Active research modes can provoke seizures in susceptible people. Keep demonstrations in preview. Test active output on an unworn bench setup. Do not use while moving, driving or operating machinery. Human studies require appropriate safety review and supervision. See the [Epilepsy Foundation guidance](https://www.epilepsy.com/what-is-epilepsy/seizure-triggers/photosensitivity).

To try the **four filled pads** around a stationary tabletop object, launch this ten-second preview. The positions are fixed. The preview does not show a background image or connect to any aircraft.

```sh
adb shell 'am start -a android.intent.action.VIEW -d "ssvepprobe://run?wave=preview&style=fill&boxes=222,236,36,36%3B222,368,36,36%3B96,302,36,36%3B348,302,36,36&bright=100&seconds=10" -p com.eegdrone.ssvepprobe'
```

## Choose a target source

| Source | What runs | What to check |
|---|---|---|
| Fixed grid | Android draws 1–12 tiles without a camera. | Baseline timing and separation. The legacy grid uses square waves with zero floor. |
| Supplied rectangles | Display-space boxes arrive by intent or deep link. | Reproduce a layout, then compare solid patches and rings. A malformed list leaves the target area blank. |
| One phone snapshot | The optional [Swift helper](ios/ObjectSSVEP.swift) uses Vision for faces, people and salient regions. | Map photo coordinates to the display and reject overlapping targets. Saliency provides locations without object names. |
| On-glasses faces | Camera2 face rectangles or bundled YuNet inference, then tap to lock. | Compare live and locked placement. The detector locates faces without identifying people. |

[Session guide](docs/SESSIONS.md) covers deep links, target order, gestures and compatibility with the iOS sample. The Android package and `ssvepprobe://run` scheme are retained for existing integrations.

<details>
<summary>Compare a hollow marker over two everyday objects</summary>

![Two stationary green outlines over a mug and a plant.](docs/images/waveguide-view.png)

*AI-generated tabletop example.* A ring leaves the center visible. Its smaller illuminated area may change the EEG response. Compare both styles at the same locations, with the same background and measured brightness. The [phone helper](ios/ObjectSSVEP.swift) can propose salient regions without knowing which one is the mug.

</details>

## What we measured on Rokid Glasses

| Historical observation on one device | Interpretation |
|---|---|
| **59.84 Hz** mean callback rate, **0.96 ms** interval SD reported for a 3,800-frame window | Android frame timestamps. The device advertised a single 60 Hz mode. |
| **99.7%** of intervals in the one-period bucket | Whole-session histogram. A callback can still miss presentation. |
| **480 × 640** surface, usable band **y = 80…559** | The renderer draws in the central 480 × 480 area. Black leaves the scene visible. |
| About **16** visible green steps, dithering near black | Visual inspection only. Optical luminance and phase still need measurement. |

These figures come from the original probe notes. The raw session is unavailable here. They do not establish emitted-light timing or decoding accuracy. [Measurement notes](docs/TIMING.md) explain the limits and provide a repeatable analysis workflow.

```sh
# From the repository root, after pulling a CSV
python3 tools/frame_stats.py /path/to/frames_123.csv
python3 -m unittest discover -s tools
```

## Code and attribution

- [Android project](glasses/RokidSSVEPProbe/) · [iOS helper](ios/ObjectSSVEP.swift) · [Offline analysis](tools/frame_stats.py). Project code in this revision is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Earlier versions released under [MIT](docs/history/MIT.txt) retain those terms.
- Third-party components keep their own licenses. The camera probe APK includes the [ONNX Runtime 1.19.2 license and notices](glasses/RokidSSVEPProbe/app/src/main/assets/licenses/).
- `yunet.onnx` and `yunet_320.onnx` use [OpenCV Zoo YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) by Shiqi Yu and Wei Wu under the [upstream license](https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/LICENSE). The [license text](glasses/RokidSSVEPProbe/app/src/main/assets/YuNet-LICENSE.txt) ships in the APK. The latter model uses a 320 × 320 input. The test frame derives from the NASA photograph distributed as `skimage.data.astronaut()`.
- Obtain the optional CXR-L SDK and sample directly from [Rokid](https://open.rokid.com/?lang=cn). Neither is distributed here. This is an independent research project.
