// SPDX-License-Identifier: Apache-2.0
import UIKit
import RGCxrClient
import RGCoreKit

@main final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey:Any]?) -> Bool {
        RGLog.setup(false)
        CxrClient.initialize(mode: .customApp, options: .init(
            appDisplayName: "Wearable Stage", pageName: JamLink.package))
        return true
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connection: UIScene.ConnectionOptions) {
        self.scene(scene, openURLContexts: connection.urlContexts)
    }
    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        for item in contexts where item.url.scheme == "cxrl" {
            _ = CxrClient.shared.handleOpenURL(item.url)
        }
    }
}
