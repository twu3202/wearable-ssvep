# Build and install on Rokid Glasses

This is a development APK for the **Rokid Glasses** profile. The Android package is
`com.eegdrone.ssvepprobe` and the entry point is `com.eegdrone.ssvepprobe.MainActivity`.
The iOS route is optional. No vendor SDK is needed to build the standalone APK.

**Use the build from this checkout.** Earlier versions can start a full-field flash and
flickering grid even when given unrecognized parameters. Check the installed build with
the glasses off your face. Read the [safety note](../README.md#try-the-still-preview).

## Build

Use JDK 17 and install Android SDK Platform 34, Build Tools 34.0.0 and Platform Tools.
Set `ANDROID_HOME` to your SDK directory, add its `platform-tools` to `PATH`, and set
`JAVA_HOME` to the JDK. This repository uses an installed Gradle (tested with 9.6.1),
without a Gradle wrapper. The first build needs access to the dependency repositories.

```sh
# From the repository root
cd glasses/RokidSSVEPProbe
gradle :app:assembleDebug :app:testDebugUnitTest
```

The debug APK is at `app/build/outputs/apk/debug/app-debug.apk`. The app uses
`arm64-v8a`, min SDK 31 and target SDK 34. These steps build a debug package for local
testing. A production signing and distribution workflow is outside this repository.

## USB debugging

Use a data-capable magnetic cable and enable debugging through the developer settings
for your glasses. With a single authorized device visible in `adb devices`:

```sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell dumpsys package com.eegdrone.ssvepprobe | grep versionName  # expect 1.1-dev
adb shell am start -n com.eegdrone.ssvepprobe/.MainActivity --es wave preview --ei seconds 10
# After the activity finishes normally
adb pull /sdcard/Android/data/com.eegdrone.ssvepprobe/files/ ./probe-files/
```

Expect two steady outlines and no permission prompt. If an earlier build used a different
signing key, Android may refuse the update. Back up any measurement files and check
the signing identity before replacing an installation. See [timing analysis](TIMING.md)
for CSV details.

## Optional iPhone route with CXR-L

We used Rokid's iOS sample to install the APK over local TCP and open a deep link. The
sample and SDK must be obtained from [Rokid](https://open.rokid.com/?lang=cn).
The [Swift file](../ios/ObjectSSVEP.swift) here is a helper for that sample, not a
standalone Xcode project. SDK versions and firmware may change the workflow.

1. Add the newly built `app-debug.apk` to the iOS app bundle. Confirm the exact name in
   **Copy Bundle Resources**. Avoid accidentally shipping a previous copy.
2. Initialize the client in `customApp` mode with `pageName` set to the package above.
   The sample we used bound to one mode per process. Its `customView` mode lacked
   app management. Relaunch after changing modes.
3. Authenticate the session. Use `installApp` with the bundled APK path. In our setup,
   larger uploads around 32 MB sometimes stalled without a callback. This is a local
   observation, not a documented store limit. The app's ABI filter keeps the APK smaller.
4. Call `openApp` with the full activity name above and URL
   `ssvepprobe://run?wave=preview&seconds=10`. The sample's own demo activity will
   fail even after a successful install. An explicit URL takes priority in the sample
   we used.
5. To propose boxes from a single photo, see [the snapshot workflow](SESSIONS.md).
   Use USB debugging for logcat and pulling the CSV files.

## Recheck on another headset

Measure the surface, usable band, apparent field of view and camera orientation. Review
the 480 × 640 bounds in `SessionPlan`, layout in `ProbeView`, angle calculations in
`MainActivity` and the optional Swift mapping together. Test your controls before using
any active mode. No other device profile has been verified.
