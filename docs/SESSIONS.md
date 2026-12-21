# Sessions and target placement

The Android app accepts an explicit activity intent with typed extras, or a
`ssvepprobe://run` URL. String extras use `--es`, integer extras use `--ei`. Extras
take precedence over query parameters of the same name.

## Preview four directional pads

Look through the center of the arrangement at a stationary object. Four separate filled squares leave it visible. This reproduces the layout in the [drone illustration](../README.md) without the animation. Use a bench target. No camera, EEG or aircraft connection is required.

```sh
adb shell 'am start -a android.intent.action.VIEW -d "ssvepprobe://run?wave=preview&style=fill&boxes=222,236,36,36%3B222,368,36,36%3B96,302,36,36%3B348,302,36,36&bright=100&seconds=10" -p com.eegdrone.ssvepprobe'
```

For a companion app, pass this URL to `openApp`. Each `%3B` separates two rectangles.

```text
ssvepprobe://run?wave=preview&style=fill&boxes=222,236,36,36%3B222,368,36,36%3B96,302,36,36%3B348,302,36,36&bright=100&seconds=10
```

| Index | Intended choice in the viewer’s frame | Top-left pixel | Center pixel |
|---|---|---|---|
| 0 | Up | (222, 236) | (240, 254) |
| 1 | Down | (222, 368) | (240, 386) |
| 2 | Left | (96, 302) | (114, 320) |
| 3 | Right | (348, 302) | (366, 320) |

Each pad is 36 × 36 display pixels. Their centers are offset from (240, 320) by 66 pixels vertically or 126 horizontally. The wider horizontal gap accommodates a wide object. The pads stay fixed if the viewer turns or the object moves. The positions describe an interface concept, not a flight coordinate system.

This build draws only the four pads at a steady level. A decoder would need to distinguish sustained attention to a pad from ordinary observation, including the option to return no choice. Empty space at the center cannot by itself provide that decision.

## Reproduce the two stationary markers

```sh
# A single-quoted remote command protects the ampersands from the device shell.
adb shell 'am start -a android.intent.action.VIEW -d "ssvepprobe://run?wave=preview&boxes=112,292,56,56%3B312,292,56,56&ring=6&seconds=10" -p com.eegdrone.ssvepprobe'
```

The same URL works as the phone's `openApp` URL. Each marker is 56 pixels wide, centered
at (140, 320) or (340, 320). The foreground scene in the [tabletop illustration](images/waveguide-view.png)
is hypothetical. This command draws only the outlines, with constant green intensity.
Use the real objects, camera and working distance you intend to study for alignment.

## Routing

| Input | Result |
|---|---|
| No waveform, or `wave=preview` | Still outlines by default, or a solid field with `style=fill`. Optional `boxes` replace the example pair. Camera and flash disabled. |
| `wave=idle` | No targets, camera or flash. Can display diagnostics with `hud=1`. |
| `wave=ramp` | Two grayscale staircases and a 0.5 Hz brightness sweep. No camera or opening flash. |
| `wave=sine` or `square` with `boxes` | Draw those rectangles in order. Camera permissions and `det` cannot override them. |
| `wave=sine` or `square` with `det=hw` or `det=yunet` and no boxes | Camera session. The tap requests permission if necessary. No detected faces means no markers. |
| `wave=sine` or `square` with neither boxes nor detector | Legacy grid. **Always square, zero floor**, including when the requested waveform is sine. |
| `wave=aim` with a detector and no supplied boxes | Calibration reticle, with a square-wave outline on the nearest locked target. |

**Active modes can flash immediately when a URL is opened.** Use trusted test inputs on
an unworn bench setup. The app is a research tool. It lacks a participant-facing consent
screen. Do not present a flashing public demo. [Safety guidance](../README.md#try-the-still-preview).

Compared with the original probe, the launcher defaults to preview, the sync flash
requires an explicit positive duration, and camera sessions require an explicit detector.
Unknown waveforms or unknown detectors on an active camera request fall back to idle.
If you used a bare `wave=sine` link for faces, add `det=hw`. The original `blob`
option was never a supported live detector.

## Parameters

| Name | Meaning |
|---|---|
| `boxes` | Up to 12 `x,y,width,height` groups separated by `;` (or `%3B`). Integer display pixels, top-left origin. Each rectangle must fit inside x ∈ [0,480), y ∈ [80,560). A malformed list blanks the target area. |
| `freqs` | Comma-separated distinct positive Hz values, assigned in order. Default 12 values, 8.0 to 15.7 in steps of 0.7. Phase offsets repeat 0, π/2, π, 3π/2. Invalid lists or too few tags for a supplied active snapshot yield idle. Valid syntax alone does not guarantee resolvable tags. |
| `targets`, `tile` | Grid count, limited by the frequency count and 12. Tile edge as a fraction of cell size, default 0.80. With four tiles the order is top, bottom, left, right. With two it is **top, bottom**. Supply boxes for left, right. |
| `style`, `ring` | For active boxes use `fill` (default) or `ring`. Border width 1–60 px, default 10, capped by box size. Preview defaults to `ring` and also accepts `fill`. |
| `bright`, `floor` | Upper green channel value 1–255. Default 140 for preview/idle, 255 otherwise. Lower level for active boxes defaults to 0 and is clamped below the upper value. These are pixel codes. |
| `maxn`, `gap` | Camera marker cap (also limited by available tags), minimum center spacing in estimated degrees, default 3.5. |
| `rot`, `tmin`, `tmax`, `eyebias`, `offx`, `offy`, `vscale` | Camera rotation (270°), marker size bounds (1.8–3.0°), upward bias (0.35 × face height), pixel offsets (0,0), vertical scale (1). Tune at a fixed distance. |
| `flashms`, `seconds`, `hud` | Optional opening sync flash in ms, automatic finish in seconds (0 disables), diagnostics (0 hides). Both timers default to 0. HUD is off for preview/idle and on otherwise. |

## Camera controls

In an explicit camera session, tap to lock the current set of display coordinates and
reset the phase reference. Tap again to resume detection. Both hardware and YuNet modes
freeze the visible set without a second capture. Swipe left/right to switch to the
fixed grid and back. Switching to the grid stops the camera and can produce a field of
flashing tiles. A swipe is **not** a stop command. Use Back or a bounded session.

On our unit the temple tap delivered `NOTIFICATION` then `ENTER`. Swipes delivered
`DPAD_LEFT/RIGHT`. The system intercepted the shutter and opened its own camera.
Hardware face rectangles use the Camera2 metadata. YuNet runs locally through ONNX
Runtime and checks a bundled reference image at startup in that mode. Its processing
can change frame timing. Measure each condition separately.

## Phone snapshot workflow

1. Open `ssvepprobe://run?wave=idle&flashms=0` and wait for a resumed session. In our
   CXR-L sample, taking a photo depended on an active matching app session.
2. Request one image using `takePhotoWithData`. Normalize orientation before passing
   the image to `ObjectSSVEP.detect`. For the helper's geometry, use the same pixel
   dimensions as the underlying `CGImage`.
3. Apply `mapToDisplay` to the detections, then `selectTargets` with `maxN: 8`. If
   the result is empty, stay idle. Calibrate using the phone's geometry and offsets.
4. Pass the selected rectangles, `freqs8` and **`wave: "preview"`** to
   `ObjectSSVEP.deeplink` for an alignment check. The helper's historical default
   waveform is sine. A second `openApp` replaces the session and can produce a
   separate CSV for the initial idle activity.

The phone's 70° photo estimate and the Android camera sensor's ~93° horizontal
estimate refer to different inputs. Neither gives a calibrated eye-to-display mapping.
Offset depends on eye position and object distance. No depth or world tracking is used.
The phone route transfers a photo to the phone. Use consenting subjects and keep
images, device logs and EEG outside public issue reports.
