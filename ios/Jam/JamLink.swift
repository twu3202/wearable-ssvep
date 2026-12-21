// SPDX-License-Identifier: Apache-2.0
import Foundation
import Combine
import RGCxrClient

/// Opt-in HUD. Audio keeps running if the companion, app or receipt is unavailable.
@MainActor final class JamLink {
    static let package = "com.eegdrone.stage"
    private let client = CxrClient.shared
    private var subscriptions = Set<AnyCancellable>()
    private var enabled = false
    private var openID: UUID?
    private var ready: String?
    private var latest: JamFrame?
    private var receipts = JamReceipts()
    private var timer: Timer?
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
    var status: (String) -> Void = { _ in }

    init() {
        client.notifyEventPublisher.receive(on: DispatchQueue.main).sink { [weak self] msg in
            guard let self, enabled, msg.cmd == "rk_custom_key", msg.subCmd == "jam",
                  let data = msg.payload, receipts.accept(data, at: now) else { return }
            status("眼镜已回执 · HUD")
        }.store(in: &subscriptions)
        RGCxrClientBLE.shared.connectionStatePublisher.receive(on: DispatchQueue.main).sink { [weak self] up in
            guard let self, enabled, !up else { return }
            reset()
            status("眼镜链路断开 · 手机继续")
        }.store(in: &subscriptions)
        client.appResumeChangeEventPublisher.receive(on: DispatchQueue.main).sink { [weak self] event in
            guard let self, enabled, ready != nil, event.packageName != Self.package else { return }
            enabled = false
            reset()
            status("眼镜应用已离开 · 点击重连")
        }.store(in: &subscriptions)
    }

    func connect() {
        guard client.isRokidAppInstalled() else { status("请先安装并连接 Rokid AI"); return }
        if !client.auth.isAuthenticated() {
            status("等待 Rokid AI 授权")
            // This HUD needs neither the glasses' microphone nor their camera.
            client.auth.authenticate(scopes: [], appName: "Wearable Stage") { [weak self] result in
                DispatchQueue.main.async {
                    switch result {
                    case .success: self?.enable()
                    case .failure: self?.status("授权未完成")
                    }
                }
            }
        } else { enable() }
    }

    private func enable() {
        guard client.setNotifyEventListenCmds(["rk_custom_key"]) == nil else {
            status("自定义通知不可用"); return
        }
        enabled = true
        status("已授权 · 演奏时连接 HUD")
        if let frame = latest, frame.state != "end" { receive(frame) }
    }

    func install() {
        guard client.auth.isAuthenticated(), RGCxrClientBLE.shared.isConnected else {
            status("请先连接眼镜并授权"); return
        }
        guard let url = Bundle.main.url(forResource: "stage-cxr", withExtension: "apk") else {
            status("包内缺少 stage-cxr.apk"); return
        }
        status("正在传送眼镜应用")
        if client.installApp(url.path, callback: { [weak self] ok in
            DispatchQueue.main.async { self?.status(ok ? "安装成功" : "安装未确认") }
        }) != nil { status("无法发起安装") }
    }

    func receive(_ frame: JamFrame) {
        guard frame.valid else { return }
        if latest?.run != frame.run { reset() }
        latest = frame
        guard enabled else { return }
        if frame.state == "end" {
            if ready == frame.run { send(frame) }
            reset()
            status("演奏已结束")
            return
        }
        guard RGCxrClientBLE.shared.isConnected else {
            status("等待伴侣连接 · 手机继续"); return
        }
        if ready == frame.run { send(frame); return }
        guard openID == nil else { return }
        let run = frame.run
        let id = UUID()
        openID = id
        status("正在打开眼镜 HUD")
        let error = client.openApp(activityName: Self.package + ".JamActivity",
                                   url: "wearable-stage://jam?run=" + run) { [weak self] ok in
            DispatchQueue.main.async { self?.didOpen(id, success: ok) }
        }
        guard error == nil else { didOpen(id, success: false); return }
        timer = Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { [weak self] _ in
            Task { @MainActor [weak self] in self?.didOpen(id, success: false) }
        }
    }

    private func didOpen(_ id: UUID, success: Bool) {
        guard openID == id, let frame = latest else { return }
        timer?.invalidate()
        openID = nil
        guard success else {
            enabled = false
            status("眼镜未打开 · 检查安装后点连接")
            return
        }
        ready = frame.run
        send(frame)
    }

    private func send(_ frame: JamFrame) {
        let data = receipts.issue(frame, at: now)
        if client.sendCustomCmd(cmd: "rk_custom_client", payload: data) != nil {
            status("状态未发出 · 手机继续")
        } else if !receipts.confirmed(at: now) {
            status("等待眼镜回执 · 手机继续")
        }
    }

    private func reset() {
        timer?.invalidate()
        timer = nil
        openID = nil
        ready = nil
        latest = nil
        // Keep sequence numbers increasing even across BLE link recovery.
        receipts.invalidate()
    }

    func pause() {
        reset()
        status(enabled ? "已暂停 · 等待演奏" : "手机独立模式")
    }
}
