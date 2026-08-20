# Getting the app onto the glasses

Two routes. The cable is better, but the phone route needs no hardware at all.

## A. Over the phone, no cable (CXR-L)

Rokid's own CXR-L sample can push an APK to the glasses over local TCP, so a debug-signed
build reaches the device with no adb involved.

The SDK and its sample are not redistributed here — get them from
[Rokid's developer site](https://open.rokid.com/sdk?lang=zh). Then, in the sample:

1. **Drop `app-debug.apk` into the app target.** The sample looks for exactly that filename in
   its bundle. Xcode's synchronised folders pick it up automatically if the project uses them;
   otherwise check Build Phases -> Copy Bundle Resources by hand.

2. **Initialise in `customApp` mode**, with `pageName` set to the glasses-side package
   (`com.eegdrone.ssvepprobe`). App management is unavailable in `customView` mode and the
   sample ships initialised that way, which is why the install button appears to be missing.
   The two modes bind once per process and are mutually exclusive.

3. **Point `openApp` at the right activity.** The sample hardcodes Rokid's own demo activity;
   with your own `pageName` that component does not exist and the call returns `success=false`
   while `installApp` still succeeds — a confusing combination. Use
   `com.eegdrone.ssvepprobe.MainActivity`.

4. **Pass parameters through the deeplink.** `openApp(activityName:url:)` prefers `url` when it
   is non-empty, which is the only way to configure the probe without adb:

   ```
   ssvepprobe://run?wave=sine&bright=200&floor=45&gap=3.5&offy=-58&det=hw
   ```

5. Authenticate, then `installApp`, then `openApp`.

**Keep the APK under ~32 MB.** Above roughly that the transport gives up, and the client sets no
timeout, so the install hangs forever with no error. `abiFilters += listOf("arm64-v8a")` is
usually enough — the other ABIs are dead weight on this device.

## B. Over adb

Needs a 5-pin magnetic cable (sold on Taobao; Rokid also ships one through their developer
programme). Enable ADB in the phone app under Settings -> Glasses -> Developer.

```
adb install -r app-debug.apk
adb shell am start -a android.intent.action.VIEW -d "ssvepprobe://run?det=hw&wave=sine"
adb pull /sdcard/Android/data/com.eegdrone.ssvepprobe/files/
```

Only this route gets you logcat and the frame-interval CSVs. Without it, the on-screen
breadcrumb log is the only diagnostic channel.

## Calibrating the overlay

Camera and waveguide are physically offset, and the parallax depends on distance, so a constant
correction can only be right at one working range. There is no eye tracking and no depth sensor;
this is the ceiling.

Point at a face and adjust `offy` (px, negative moves the marker up) until the marker sits on
the eyes. `eyebias` additionally biases the marker off the box centroid toward the eyes, which
is where people actually fixate — and for SSVEP the flicker has to land where the fovea will be,
not merely near the face.

Changing only the deeplink needs no APK reinstall — rebuild the phone app and press `openApp`.
