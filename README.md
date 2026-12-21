# Wearable SSVEP

**Visual targets for brain–computer interface research on see-through smart glasses.**
The first implementation runs on Rokid Glasses. It draws stimuli on the glasses themselves, so a participant can look at something in the room instead of a separate stimulus monitor.

[简体中文](README.zh-CN.md) · [Build and install](docs/INSTALL.md) · [Session parameters](docs/SESSIONS.md) · [Display measurements](docs/TIMING.md)

![Simulated first-person view of a mug and a plant on a table. A hollow green square marks each object and leaves the surface visible.](docs/images/waveguide-view.png)

*Static, AI-generated illustration of two display-space targets. The green outlines represent light added by the waveguide. Their brightness is illustrative. This is neither a through-lens photograph nor a detection or EEG result.*

## What would choosing the mug involve?

1. **Place two targets.** A researcher supplies two rectangles, or a phone proposes regions from a snapshot. The glasses can also locate faces on their own. The device has no built-in concept of “mug” or “plant” in this project.
2. **Hold their positions.** Draw hollow squares so the objects remain visible. Locking freezes pixels on the display. Turning your head will move the squares relative to the room.
3. **Tag the choices.** In an active experiment each target varies in brightness at its assigned frequency and phase. A steady-state visual evoked potential (SSVEP) is a brain response to periodic visual stimulation that can be measured with EEG.
4. **Decode elsewhere.** A separate EEG system would synchronize the recording, estimate which target was attended to, and abstain when uncertain. **This repository ends at stimulus presentation and frame logging.** It includes no EEG acquisition, classifier, eye tracker or command execution.

The portable part today is the stimulus display. A full mobile BCI still needs electrodes, a recorder and a decoder. The Android app can run without a phone after installation.

## Try the still preview

Build from this revision with **JDK 17**, **Android SDK 34** and a local Gradle installation. We used Gradle 9.6.1. See [installation](docs/INSTALL.md) for the SDK setup and the optional phone route.

```sh
cd glasses/RokidSSVEPProbe
gradle :app:assembleDebug :app:testDebugUnitTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.eegdrone.ssvepprobe/.MainActivity --es wave preview --ei seconds 10
```

Expect two stationary green outlines in the center band, with no camera request, modulation or startup flash. They appear at fixed coordinates even if there is nothing on the table. The launcher also opens this preview. **Older builds can flash at launch.** Check for version `1.1-dev` (code 2) before wearing the glasses.

> **Flashing light warning.** Active research modes can provoke seizures in susceptible people. Keep demonstrations in preview. Test active output on an unworn bench setup. Do not use while moving, driving or operating machinery. Human studies require appropriate safety review and supervision. See the [Epilepsy Foundation guidance](https://www.epilepsy.com/what-is-epilepsy/seizure-triggers/photosensitivity).

## Choose a target source

| Source | What runs | What to check |
|---|---|---|
| Fixed grid | Android draws 1–12 tiles without a camera. | Baseline timing and separation. The legacy grid uses square waves with zero floor. |
| Supplied rectangles | Display-space boxes arrive by intent or deep link. | Reproduce a layout, then compare solid patches and rings. A malformed list leaves the target area blank. |
| One phone snapshot | The optional [Swift helper](ios/ObjectSSVEP.swift) uses Vision for faces, people and salient regions. | Map photo coordinates to the display and reject overlapping targets. Saliency provides locations without object names. |
| On-glasses faces | Camera2 face rectangles or bundled YuNet inference, then tap to lock. | Compare live and locked placement. The detector locates faces without identifying people. |

[Session guide](docs/SESSIONS.md) covers deep links, target order, gestures and compatibility with the iOS sample. The Android package and `ssvepprobe://run` scheme are retained for existing integrations.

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
- Third-party components keep their own licenses. The APK includes the [ONNX Runtime 1.19.2 license and notices](glasses/RokidSSVEPProbe/app/src/main/assets/licenses/).
- `yunet.onnx` and `yunet_320.onnx` use [OpenCV Zoo YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) by Shiqi Yu and Wei Wu under the [upstream license](https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/LICENSE). The [license text](glasses/RokidSSVEPProbe/app/src/main/assets/YuNet-LICENSE.txt) ships in the APK. The latter model uses a 320 × 320 input. The test frame derives from the NASA photograph distributed as `skimage.data.astronaut()`.
- Obtain the optional CXR-L SDK and sample directly from [Rokid](https://open.rokid.com/?lang=cn). Neither is distributed here. This is an independent research project.
