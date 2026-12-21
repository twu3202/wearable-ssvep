# Wearable Stage for Android

For the optional CXR-S build and companion protocol see [iPhone + Rokid](../../../ios/README.md). The rest of this page covers the default build.

This API 31+ display has no camera, model, decoder or native libraries. It uses
the same 480 × 640 layout as [the host](../../../stage/public/scenes.json).
Gradle copies it, LICENSE and NOTICE into the APK. From the Android project
directory, use the same Gradle and Android SDK setup as the probe.

```sh
gradle :stage:testDebugUnitTest :stage:assembleDebug
adb install -r stage/build/outputs/apk/debug/stage-debug.apk
adb shell am start -n com.eegdrone.stage/.MainActivity --es scene drums
adb shell am start -a android.intent.action.VIEW -d 'wearable-stage://show?scene=ensemble'
```

The default static preview has no poller or frame loop. Left and right switch
between the two local scenes. The usable vertical band is y=80 through 559.

## Optional host mirror

With the host running, forward its loopback port and opt into the mirror.

```sh
adb reverse tcp:18765 tcp:18765
adb shell am start -n com.eegdrone.stage/.MainActivity --ei link 1
```

The URL equivalent is `wearable-stage://show?scene=drums&link=1`. The host
controls the mirrored scene. A single worker polls
`http://127.0.0.1:18765/v1/display` about every 400 ms. The first GET uses
`?mode=preview`. Subsequent previews send `?mode=preview&run=<run>`.
After the first frame callback, the active display sends
`?mode=bench&run=<run>&trial=<uuid>`. Each confirmed start generates one
UUID v4, reused until the trial stops. A changed trial identifies a restart
even if no poll caught the intervening preview.

No selection is sent. Preview repaints only when visible content changes.
Pause cancels polling and discards late results. Resume starts in preview.
Relaunch without `link` and remove the forwarding with
`adb reverse --remove tcp:18765` when done.

## Optical bench only

**Use an unworn device and keep flashing light out of view.** The integer
intent extra `--ei bench 1` enables a local confirmation prompt. URLs cannot
enable this option. In linked mode the host must also be running. While the
activity has focus, press and release Enter or D-pad center in under 500 ms.
Repeated, canceled and unmatched key events do not start a trial. Android
can also deliver synthesized key events. This check cannot authenticate
physical touch or distinguish the launching app from adb.

Only four squares modulate, using the configured frequencies and phases in
radians. Green values span 45–255. Vsync timestamps drive the sine samples,
with no frame history, animated HUD or brightness override. The heartbeats
report bench mode after the first frame callback. They do not measure light.

A second press stops on key-down. The display reverts to static after 15 s,
focus loss, pause, a new intent, a scene or run change, a stopped host, a
failed request or 900 ms without fresh status in linked mode. The app checks
the time limit on frame callbacks. A stalled display can hold the last frame.
Recovery always requires another local confirmation. Host state may lag by
a poll interval or, on disconnect, the host's heartbeat timeout.
