# From frame callbacks to emitted light

## What the original probe reported

The first public revision (`5d8f933`) summarized one Rokid Glasses unit. Raw logs, firmware
details and an optical reference recording were not bundled with it. These are historical
observations. A fresh run should report software and optical measurements separately.

| Observation | Source or limitation |
|---|---|
| 60 Hz reported, only a 60 Hz mode exposed | Android Display API on the test device |
| 59.84 Hz mean, 0.96 ms interval SD reported for 3,800 frames | Choreographer timestamp summary from the original notes. The current HUD alone cannot reproduce a 3,800-frame window. |
| 99.7% in the single-period bucket, no off-grid intervals reported | Whole-session histogram with a tolerance of 0.15 periods. Small deviations still fall inside a bucket. |
| 480 × 640 surface with a 480 × 480 central band | Use the half-open vertical interval [80, 560). The assumed horizontal display field of 24° is an estimate. |
| Roughly 16 visible steps and dithering in the darkest ~12% | Visual ramp inspection, including a slow 0.5 Hz sweep. No photometric calibration. |
| ~93° sensor-axis field of view, 640 × 360 stream rotated 270° | Sensor size and focal length estimate, plus observed camera stream. The upright horizontal axis differs after rotation. |
| Camera2 SIMPLE, up to 10 faces | Advertised hardware capability. Actual detections depend on scene and distance. |

## Why the timestamps matter

For each target the renderer evaluates a sine at the current frame time, with the chosen
frequency and phase. A square wave uses its sign. An active sine box scales the value
to the selected green-channel range. The next sample uses elapsed time even after a
missed callback. The previous frame may have been held for longer, changing the actual
light waveform and its spectrum. Rendering, scanout and the optics are outside the CSV.

At exactly 60 Hz, cycles of 7, 6, 5 and 4 frames correspond to about 8.571, 10, 12 and
15 Hz. At 59.84 Hz the same arithmetic gives 8.549, 9.973, 11.968 and 14.960 Hz.
The measured callback mean can itself include missed frames. Neither list guarantees
phase lock. The default twelve tags are experimental. Using a floor such as 45 may
avoid the visually dithered range at a cost in modulation depth. Validate with a sensor.

## Reproduce a software measurement without flashing

With the current APK installed, start an idle session. Keep the device awake during
the measurement. A normal activity finish writes a file if at least two callbacks arrived.
Forced termination may skip it.

```sh
adb shell am start -n com.eegdrone.ssvepprobe/.MainActivity --es wave idle --ei hud 0 --ei seconds 30
# Wait until it finishes, then pull the files and choose the CSV for this run.
adb pull /sdcard/Android/data/com.eegdrone.ssvepprobe/files/ ./probe-files/
python3 tools/frame_stats.py ./probe-files/frames_123.csv  # replace with the actual name
```

The first callback establishes the reference, so N callbacks produce N−1 intervals.
The CSV metadata includes launch settings, total frames and the latest **up to 600**
intervals' mean-derived rate, population SD and worst interval. The rows cover the
**whole session**. The Python tool recomputes both windows and accepts older decimal-comma
dumps. The histogram rounds each interval divided by the upper median to the nearest
integer. Off-grid is an overlapping flag, not another bucket. Long intervals exceed
1.5 times the median. Record the session's controls as well. The CSV is not an event log.

## What a replication should retain

1. Device, firmware, build revision, launch URL without sensitive data, target layout,
   nominal frequencies, brightness, ambient lighting, session duration and heat state.
2. Callback CSV for idle, fixed grid, locked boxes and live detection separately. Disable
   the HUD during comparisons. Its histogram sorts the session history at draw time.
3. On an **unworn** device, record emitted light at each target against a shared time
   reference. Compare onset, periodicity, phase drift, missed transitions, harmonics
   and contrast on dark and bright backgrounds. A startup flash alone cannot establish
   synchronization throughout a session.
4. If adding EEG, record an optical reference in the acquisition clock domain and a
   target-to-tag map for each trial. Separate prompted classification, rejection during
   intentional non-selection and errors per hour of actual idle exposure.
