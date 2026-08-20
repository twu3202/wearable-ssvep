# Rokid Glasses SSVEP Probe

Measuring what the Rokid Glasses display can actually do, and driving an SSVEP
(steady-state visual evoked potential) stimulus on it — including markers anchored to faces
the glasses detect themselves.

Rokid publishes no display timing figures, and the numbers circulating online turn out to
belong to a different product. Everything below was measured on the device.

## Measured facts

| | Value | How |
|---|---|---|
| Refresh rate | **59.84 Hz** (claims 60.00) | vsync timestamps via `Choreographer` |
| Supported modes | **`[60]` only** | `Display.getSupportedModes()` |
| Frame jitter | **0.96 ms** std | 3800-frame window |
| Single-vsync intervals | **99.7%** | whole-session histogram |
| Off-grid intervals | **none** | every gap an integer multiple of 16.71 ms |
| Surface | 480 x 640, content band y in [80, 560] | `Display`, matches Rokid's guidance |
| Camera FOV | **~93 deg** horizontal | computed from `SENSOR_INFO_PHYSICAL_SIZE` / focal length |
| Camera stream | 640 x 360, needs **270 deg** rotation to stand upright | measured |
| Greyscale | real, ~16 distinguishable steps, smooth at 0.5 Hz | static ramp, judged by eye |
| Dithering | visible in the darkest ~12% | fine ramp in the dark end |
| Hardware face detect | `SIMPLE`, max 10 faces | `STATISTICS_INFO_*` |

Two claims found online that did **not** survive measurement:

* "90/120/144/180 Hz" — from a community teardown whose config file also lists Visionox AMOLED
  and Sharp 4K panels; that is leftover Qualcomm BSP boilerplate, not this device.
* "60 Hz, 1080p micro-OLED" — that is **Rokid Max**, a different product entirely.

### What the timing means for SSVEP

Frame intervals are cleanly vsync-quantised with no smearing, so a wall-clock stimulus behaves
exactly as intended: a dropped frame costs amplitude, never frequency or phase.

At 60 Hz, a **square** wave only stays bit-identical cycle to cycle at frequencies dividing the
refresh. In the usual 8-16 Hz band that is `60/7, 60/6, 60/5, 60/4` = 8.571 / 10 / 12 / 15 Hz —
exactly four, and no other refresh-locked set in that band is free of second-harmonic
collisions. More targets therefore require **sampled sinusoidal** stimulation, which this panel
can render because its greyscale is genuine. Keep a DC floor (`floor=45` or so) to stay out of
the dithered dark end.

## Practical findings

* **The shutter button is unusable.** YodaOS intercepts it at system level and switches to the
  stock camera UI; no `KeyEvent` reaches a third-party app.
* **The temple touchpad does deliver keys.** A tap arrives as `KEYCODE_NOTIFICATION(83)` then
  `KEYCODE_ENTER(66)`; a swipe as `KEYCODE_DPAD_LEFT/RIGHT`. Up/down never arrive.
* **You can sideload without a cable.** Rokid's own CXR-L sample installs an APK from the phone
  over local TCP, so a debug-signed APK reaches the glasses with no adb. See `ios/`.
* **Keep the APK under ~32 MB.** The CXR upload transport stops above roughly that, and the
  client sets no timeout — the install simply never calls back. Restricting to `arm64-v8a`
  saved 23 MB of ABIs the glasses can never run.

## Layout

```
glasses/RokidSSVEPProbe/   Android app: timing probe + SSVEP stimulus + on-glasses face anchoring
ios/ObjectSSVEP.swift      Phone-side detection path (Vision), kept for reference
docs/                      Integration notes
```

## The app

Three modes, driven from the touchpad:

| Gesture | Action |
|---|---|
| Tap | aiming <-> locked |
| Swipe fwd/back | static mode on/off (fixed grid, camera off) |

**Aiming** streams the camera and flickers a marker on each detected face, following it.
**Locked** freezes those markers so the stimulus stops moving — a target that tracks a face
would shift its retinal position throughout the decoding window and weaken the response being
recorded. **Static** is the plain grid for stimulus work with no vision involved.

Every parameter is settable from the launch deeplink, so tuning needs no rebuild:

```
ssvepprobe://run?wave=sine&bright=200&floor=45&freqs=8.0,8.7,9.4&gap=3.5&offy=-58&det=hw
```

`wave` square|sine|ramp|idle · `bright` `floor` 0-255 · `gap` target separation in degrees ·
`offy` vertical calibration in px · `det` hw|yunet|blob · `hud` 0 to hide the overlay while
recording · `seconds` auto-exit and dump frame intervals to CSV.

### Detectors

`det=hw` uses the camera ISP's own face rectangles: **zero inference cost**, produced alongside
every frame, which is what makes a live preview possible. Boxes are loose — it is tuned to
assist autofocus — but that is acceptable while merely aiming.

`det=yunet` runs YuNet on ONNX Runtime: tighter boxes and much better on small/distant faces,
at ~140 ms per pass on this hardware. The decode was verified against OpenCV's reference
`FaceDetectorYN` before porting, and the app self-tests it at launch against a bundled image
with a known answer (`SELFTEST OK` in the breadcrumb log).

### Debugging without adb

Installed over CXR-L there is no logcat, so the app keeps a small **breadcrumb log** in internal
storage and paints its tail on screen. It survives restarts and records uncaught exceptions,
including on the camera thread. It exists because an early bug restarted the Activity mid-capture
and took every explanation with it.

## Licence and attribution

Our code is MIT (see `LICENSE`).

* **YuNet** (`app/src/main/assets/yunet*.onnx`) is from
  [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet),
  by Shiqi Yu and Wei Wu. Redistributed under its own licence; not our work.
  `yunet_320.onnx` is the same weights re-exported at 320x320 input.
* `selftest_320x240.gray` is derived from `skimage.data.astronaut()`, a NASA public-domain
  photograph.
* **The Rokid CXR-L SDK is deliberately NOT included here.** It is distributed by Rokid under
  `Copyright 2025 Rokid` with no redistribution licence. Get it from
  [Rokid's developer site](https://open.rokid.com/sdk?lang=zh).
