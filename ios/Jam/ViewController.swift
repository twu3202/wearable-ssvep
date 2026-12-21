// SPDX-License-Identifier: Apache-2.0
import UIKit
import WebKit
import Foundation
import RGCxrClient

/// The local page owns the audio clock. The companion is optional.
final class ViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKDownloadDelegate {
    private let link = JamLink()
    private let microphone = JamMicrophone()
    private let label = UILabel()
    private var web: WKWebView!
    private var captureRun: String?
    private var exports = [ObjectIdentifier:URL]()
    private let page = Bundle.main.url(forResource: "jam", withExtension: "html")!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.067, green: 0.082, blue: 0.094, alpha: 1)
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "jam")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.isOpaque = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.loadFileURL(page, allowingReadAccessTo: page)

        label.text = "手机独立模式"
        label.font = .systemFont(ofSize: 12)
        label.textColor = .white
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.75
        link.status = { [weak self] text in self?.label.text = text }
        let connect = UIButton(type: .system)
        connect.setTitle("连接眼镜", for: .normal)
        connect.addTarget(self, action: #selector(connectHUD), for: .touchUpInside)
        let install = UIButton(type: .system)
        install.setTitle("安装 HUD", for: .normal)
        install.addTarget(self, action: #selector(installHUD), for: .touchUpInside)
        let row = UIStackView(arrangedSubviews: [label, connect, install])
        row.spacing = 12
        row.tintColor = .systemMint
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        [row, web!].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; view.addSubview($0) }
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: safe.topAnchor),
            row.leftAnchor.constraint(equalTo: safe.leftAnchor, constant: 12),
            row.rightAnchor.constraint(equalTo: safe.rightAnchor, constant: -12),
            row.heightAnchor.constraint(equalToConstant: 44),
            web.topAnchor.constraint(equalTo: row.bottomAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(suspendJam),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    @objc private func connectHUD() { link.connect() }

    @objc private func installHUD() {
        let alert = UIAlertController(title: "安装眼镜端应用？",
            message: "将包内的 Stage CXR 版本安装到已连接的眼镜。它与普通 Stage 使用同一包名。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        alert.addAction(UIAlertAction(title: "安装", style: .default) { [weak self] _ in self?.link.install() })
        present(alert, animated: true)
    }

    @objc private func suspendJam() {
        captureRun = nil
        microphone.stop()
        web.evaluateJavaScript("window.WearableJam?.stop()")
        link.pause()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        suspendJam()
        webView.loadFileURL(page, allowingReadAccessTo: page)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.webView === web, web.url == page,
              let obj = message.body as? [String:Any], let kind = obj["kind"] as? String,
              let run = obj["run"] as? String, UUID(uuidString: run)?.uuidString.lowercased() == run else { return }
        switch kind {
        case "startMic":
            captureRun = run
            microphone.start(onLevels: { [weak self] values, age in
                guard let self, self.captureRun == run else { return }
                self.web.callAsyncJavaScript("window.WearableJam.levels(run, levels, age)",
                    arguments: ["run":run, "levels":values, "age":age], in: nil, in: .page, completionHandler: nil)
            }, onError: { [weak self] text in
                guard let self, self.captureRun == run else { return }
                self.captureRun = nil
                self.web.callAsyncJavaScript("window.WearableJam.microphoneError(run, text)",
                    arguments: ["run":run, "text":text], in: nil, in: .page, completionHandler: nil)
            })
        case "stopMic":
            if captureRun == run { captureRun = nil; microphone.stop() }
        case "snapshot":
            if let data = try? JSONSerialization.data(withJSONObject: obj),
               let frame = try? JSONDecoder().decode(JamFrame.self, from: data) { link.receive(frame) }
        default: break
        }
    }

    // Only the bundled document may drive the native bridge.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload && action.request.url?.scheme == "blob" {
            decisionHandler(.download)
        } else { decisionHandler(action.request.url == page ? .allow : .cancel) }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let ext = response.mimeType == "audio/wav" ? "wav" : "json"
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "." + ext)
        exports[ObjectIdentifier(download)] = file
        completionHandler(file)
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let file = exports.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: file) }
        present(sheet, animated: true)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = exports.removeValue(forKey: ObjectIdentifier(download)) { try? FileManager.default.removeItem(at: file) }
        label.text = "导出失败"
    }
}
