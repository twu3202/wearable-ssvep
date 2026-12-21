// SPDX-License-Identifier: Apache-2.0
import Accelerate
import AVFAudio
import os
import UIKit

/// One writer (the audio I/O thread) and one reader (the main run loop).
/// Only the energy and the number of samples survive across audio buffers.
nonisolated private final class JamMeter: @unchecked Sendable {
    private let rate: Double
    private let lock = OSAllocatedUnfairLock()
    private static let capacity = 20
    private var levels = [Double](repeating: 0, count: capacity)
    private var count = 0
    private var firstHost: UInt64 = 0
    private var firstOffset = 0

    // Producer-only state. Alternate 221 / 220 samples at 44.1 kHz.
    private var startHost: UInt64 = 0
    private var startOffset = 0
    private var energy = 0.0
    private var samples = 0
    private var target = 0
    private var fraction = 0.5
    private var nextSample: Double?
    private var gap = false

    init(rate: Double) { self.rate = rate }

    // Construct outside the main actor. This callback cannot block, allocate
    // buffers, schedule UI work, or keep pointers to the device's samples.
    func makeSink() -> AVAudioSinkNode {
        AVAudioSinkNode(receiverBlock: { [self] time, frames, input in
            let stamp = time.pointee
            let audio = input.pointee.mBuffers
            guard stamp.mFlags.contains(.hostTimeValid), audio.mNumberChannels == 1,
                  let data = audio.mData, Int(audio.mDataByteSize) >= Int(frames) * 4 else {
                gap = true
                samples = 0
                energy = 0
                return noErr
            }
            // Select the first physical microphone channel on multichannel inputs.
            if stamp.mFlags.contains(.sampleTimeValid) {
                if let nextSample, nextSample != stamp.mSampleTime {
                    gap = true
                    samples = 0
                    energy = 0
                }
                nextSample = stamp.mSampleTime + Double(frames)
            }
            let pcm = data.assumingMemoryBound(to: Float.self)
            var offset = 0
            while offset < Int(frames) {
                if samples == 0 {
                    fraction += rate / 200
                    target = Int(fraction)
                    fraction -= Double(target)
                    startHost = stamp.mHostTime
                    startOffset = offset
                }
                let n = min(target - samples, Int(frames) - offset)
                var sum: Float = 0
                vDSP_svesq(pcm + offset, 1, &sum, vDSP_Length(n))
                energy += Double(sum)
                samples += n
                offset += n
                if samples == target {
                    publish(sqrt(energy / Double(samples)))
                    samples = 0
                    energy = 0
                }
            }
            return noErr
        })
    }

    private func publish(_ rms: Double) {
        guard lock.lockIfAvailable() else { gap = true; return }
        if gap || count == levels.count { count = 0 }
        gap = false
        if count == 0 {
            firstHost = startHost
            firstOffset = startOffset
        }
        levels[count] = rms.isFinite ? rms : 0
        count += 1
        lock.unlock()
    }

    func drain() -> ([Double], Double)? {
        // Explicitly copy into independent storage. Sharing an Array buffer
        // with the UI would force copy-on-write on the next audio callback.
        var batch = [Double](repeating: 0, count: Self.capacity)
        lock.lock()
        let n = count
        for i in 0..<n { batch[i] = levels[i] }
        let host = firstHost
        let offset = firstOffset
        count = 0
        lock.unlock()
        guard n > 0 else { return nil }
        batch.removeLast(Self.capacity - n)
        let now = mach_absolute_time()
        guard now >= host else { return nil }
        let age = AVAudioTime.seconds(forHostTime: now - host) - Double(offset) / rate
        return (batch, max(0, age * 1000))
    }
}

/// Foreground use only. Call start from a user gesture and stop on pause.
@MainActor
final class JamMicrophone {
    private var generation = 0
    private var engine: AVAudioEngine?
    private var timer: Timer?
    private var observers = [NSObjectProtocol]()
    private var restoreSession: (() -> Void)?
    private var reportError: ((String) -> Void)?
    private var reportLevels: (([Double], Double) -> Void)?
    private var lastBatch: CFTimeInterval = 0

    func start(onLevels: @escaping (_ levels: [Double], _ ageMs: Double) -> Void,
               onError: @escaping (String) -> Void) {
        stop()
        reportError = onError
        reportLevels = onLevels
        guard UIApplication.shared.applicationState == .active else {
            fail("请在前台点击开启麦克风。")
            return
        }
        guard Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") != nil else {
            fail("应用缺少麦克风用途说明。")
            return
        }
        let id = generation
        observe(UIApplication.didEnterBackgroundNotification, "已切到后台，请重新开启跟拍。")
        let reply: @Sendable (Bool) -> Void = { [weak self] granted in
            Task { @MainActor [weak self] in
                guard let self, self.generation == id else { return }
                guard granted else {
                    self.fail("请在系统设置中允许麦克风访问。")
                    return
                }
                guard UIApplication.shared.applicationState != .background else {
                    self.fail("请返回前台再开启跟拍。")
                    return
                }
                self.capture()
            }
        }
        if #available(iOS 17, *) {
            AVAudioApplication.requestRecordPermission(completionHandler: reply)
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission(reply)
        }
    }

    private func capture() {
        let session = AVAudioSession.sharedInstance()
        let category = session.category, mode = session.mode, options = session.categoryOptions
        let duration = session.preferredIOBufferDuration
        do {
            try session.setCategory(.playAndRecord, mode: .default,
                                    options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP])
            // WKWebView may still be playing. Do not deactivate the shared session.
            restoreSession = {
                guard session.category == .playAndRecord else { return }
                try? session.setPreferredIOBufferDuration(duration)
                try? session.setCategory(category, mode: mode, options: options)
            }
            try? session.setPreferredIOBufferDuration(0.01)
            try session.setActive(true)
            guard session.isInputAvailable else { fail("没有可用的麦克风。"); return }
            let engine = AVAudioEngine()
            self.engine = engine
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate >= 8000, format.channelCount > 0,
                  format.commonFormat == .pcmFormatFloat32, !format.isInterleaved else {
                fail("当前麦克风格式不可用，请切换音频设备。")
                return
            }
            let meter = JamMeter(rate: format.sampleRate)
            let sink = meter.makeSink()
            engine.attach(sink)
            engine.connect(input, to: sink, format: format)
            try engine.start()
            observe(AVAudioSession.interruptionNotification, "音频已中断，请重新开启跟拍。")
            observe(AVAudioSession.routeChangeNotification, "音频设备已切换，请重新开启跟拍。")
            observe(AVAudioSession.mediaServicesWereLostNotification, "音频服务不可用，请稍后重新开启跟拍。")
            observe(AVAudioSession.mediaServicesWereResetNotification, "音频服务已重置，请重新开启跟拍。")
            observe(.AVAudioEngineConfigurationChange, "音频配置已更改，请重新开启跟拍。", object: engine)
            let id = generation
            lastBatch = CACurrentMediaTime()
            let timer = Timer(timeInterval: 0.025, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.generation == id else { return }
                    if let (levels, age) = meter.drain(), age < 250 {
                        self.lastBatch = CACurrentMediaTime()
                        self.reportLevels?(levels, age)
                    } else if CACurrentMediaTime() - self.lastBatch > 1 {
                        self.fail("没有收到麦克风数据，请检查音频设备后重试。")
                    }
                }
            }
            self.timer = timer
            RunLoop.main.add(timer, forMode: .common)
        } catch {
            fail("无法启动麦克风。\(error.localizedDescription)")
        }
    }

    private func observe(_ name: Notification.Name, _ message: String, object: AnyObject? = nil) {
        let id = generation
        let token = NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) {
            [weak self] event in
            if name == AVAudioSession.interruptionNotification,
               event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.ended.rawValue {
                return
            }
            if name == AVAudioSession.routeChangeNotification,
               let raw = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt {
                switch AVAudioSession.RouteChangeReason(rawValue: raw) {
                case .oldDeviceUnavailable, .newDeviceAvailable, .noSuitableRouteForCategory:
                    break
                default:
                    // Our own category change is asynchronous. The engine reports
                    // format changes separately via AVAudioEngineConfigurationChange.
                    return
                }
            }
            // Never tear down the engine on its configuration notification thread.
            Task { @MainActor [weak self] in
                guard let self, self.generation == id else { return }
                self.fail(message)
            }
        }
        observers.append(token)
    }

    private func fail(_ message: String) {
        let callback = reportError
        stop()
        callback?(message)
    }

    func stop() {
        generation &+= 1
        reportError = nil
        reportLevels = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
        timer?.invalidate()
        timer = nil
        engine?.stop()
        engine = nil
        restoreSession?()
        restoreSession = nil
    }

    isolated deinit { stop() }
}
