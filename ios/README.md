# Run Jam on iPhone with a Rokid HUD

The iPhone owns beat tracking, audio playback and the mix. The optional glasses screen mirrors the current bar, nominal BPM and enabled parts. It acknowledges each applied state. An outage can leave the phone playing by itself. The HUD never starts a stimulus or generates a selection.

## What has been verified

- An unsigned iPhone arm64 build with the local CXR-L 1.0.4 sample, iOS deployment target 16.6 and Xcode 27.3. The target contained the generated HTML and the CXR-S Stage APK.
- Android debug builds with and without CXR-S. The optional build was compiled against the vendor 1.13 AAR. The default APK has no CXR dependency.
- A Swift payload decoded in Java and a Java receipt accepted in Swift. Duplicate, stale and malformed receipts are rejected. Browser tests exercised simulated microphone and native callbacks.

Still open on physical hardware: signing and installation, app registration, authorization scopes, foreground callbacks, binary Caps framing through Rokid AI, actual acknowledgements, simultaneous microphone and Web Audio operation, audio latency and battery drain. The cross-language test checks the application payload only. A real EEG headset and its decoder are separate integrations.

## Build a local workspace

Get the [CXR-L iOS sample](https://rokid-ota.oss-cn-hangzhou.aliyuncs.com/toB/Document/CXR-L/v1.0.4/iOS/ios_cxr_l_sample.zip) from [Rokid](https://open.rokid.com/?lang=cn). Use the sample with its dependencies installed via CocoaPods. Our tested lockfile used RGCxrClient 1.0.4 and RGCoreKit 0.0.2. If needed, pin the RGCxrClient pod to that version before running `pod install`. Keep the sample and its licensed SDKs outside this repository.

From the repository root, build the glasses APK using JDK 17 and Android SDK 34. The optional dependency comes from [Rokid Maven](https://maven.rokid.com/repository/maven-public/com/rokid/cxr/cxr-service-bridge/maven-metadata.xml). A local alternative is `-PstageCxrAar=/absolute/path/to/cxr-service-bridge-1.13.aar`.

```sh
gradle -p glasses/RokidSSVEPProbe -PstageCxr=true :stage:testDebugUnitTest :stage:assembleDebug
python3 ios/prepare_jam.py /path/to/ios_cxr_l_sample \
  glasses/RokidSSVEPProbe/stage/build/outputs/apk/debug/stage-debug.apk \
  /path/to/new/WearableJam
```

The script creates a new workspace outside the original sample. It copies the installed project dependencies, storyboard and assets. It uses the Swift sources in [Jam](Jam/) as the app, adds microphone usage text, aligns older pod deployment targets in the copy and bundles the page and APK. It refuses to overwrite an existing directory. After a page source change, run `npm run pack --prefix stage` first.

Open the generated `CXRClientDemo.xcworkspace`. Check the app identifier, signing team and callback scheme against your registered app. The bundled Pod in this setup targets a physical arm64 iPhone. A simulator build cannot verify this SDK. The generated app inherits the sample bundle identifier and can replace a signed sample with the same ID. The CXR and non-CXR glasses builds share `com.eegdrone.stage`.

## First device check

1. Run the demo standalone on the phone. For live input, use headphones and count four distinct beats. An AVAudioEngine sink measures 5 ms RMS frames and passes small batches into the embedded page. The input graph has no speaker output. Moving the app to the background stops the take.
2. Pair the glasses using Rokid AI. Tap **连接眼镜** on the phone and complete authorization. The app asks for no glasses camera or microphone scopes. Confirm this is allowed on the actual companion version. The phone's own mic permission is requested separately.
3. If the CXR build is missing, tap **安装 HUD** and confirm the installation on the paired device. Alternatively install the CXR APK once via adb. The launch target is `com.eegdrone.stage.JamActivity` with `wearable-stage://jam?run=<lowercase-UUID>`. The SDK is initialized once in CustomApp mode for this package.
4. Start a new take. A connected phone, successful launch and **眼镜已回执** are three different checks. Verify the bar and parts on the display. End the take. Repeat without a computer or adb forwarding. If the wireless route fails, compare the session and message details below before making any timing claims.

## Message contract

The [Rokid companion](https://open.rokid.com/?lang=cn) mediates CXR-L on iOS. The [vendor glasses example](https://rokid-ota.oss-cn-hangzhou.aliyuncs.com/toB/Document/CXR-L/v1.0.1/image/samples/sSDKSampleforCXR.zip) uses the same two command names with an older bridge. This project defines its own binary UTF-8 payloads. The iOS sample's transport writes Data to a binary Caps field and treats the first string in a notification as the subcommand. The example APK itself uses a text reply. Check the installed firmware's actual data mapping on first connection.

| Direction | SDK call | Fields |
|---|---|---|
| Phone → glasses | `sendCustomCmd` on `rk_custom_client` | Caps field 0 as binary, `W1\|run\|seq\|bpm\|bar\|mask\|state` |
| Glasses → phone | `sendMessage` on `rk_custom_key` | Field 0 as string `jam`, field 1 as binary `A1\|run\|seq` |

The phone sends roughly one snapshot per second plus an end message. Drum, bass and piano bits are 1, 2 and 4. States are `wait`, `live` and `end`. The focused Activity requires the correct run and increasing sequence. Old state clears after five seconds without a new update. The receipt confirms the app processed the snapshot. It cannot prove that the display emitted light. No audio, EEG windows or note timing travel over this route. The display stays steady. The original probe's bench procedure remains separate.

For a local Swift contract check run

```sh
swiftc ios/Jam/JamWire.swift ios/Tests/main.swift -o /tmp/jam-wire-check
/tmp/jam-wire-check
```
