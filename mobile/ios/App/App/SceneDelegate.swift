import UIKit
import Capacitor
import CapawesomeCapacitorAppShortcuts

/// iOS 27 SDK apps must use the UIScene life cycle (the Capacitor 7 template is AppDelegate-only).
/// The window and MainViewController come from Main.storyboard (Info.plist UISceneStoryboardFile);
/// URL opens and quick actions, which now reach the scene instead of the AppDelegate, are forwarded to Capacitor.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var launchShortcut: UIApplicationShortcutItem?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        launchShortcut = connectionOptions.shortcutItem // sent once the bridge (and the plugin) exists
        if let url = connectionOptions.urlContexts.first?.url {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
        }
        if let activity = connectionOptions.userActivities.first {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
        }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        if let item = launchShortcut {
            launchShortcut = nil
            postShortcut(item)
        }
    }

    // Home screen quick action "scan" (Info.plist UIApplicationShortcutItems) -> AppShortcuts "click" event.
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
                     completionHandler: @escaping (Bool) -> Void) {
        postShortcut(shortcutItem)
        completionHandler(true)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }

    private func postShortcut(_ item: UIApplicationShortcutItem) {
        NotificationCenter.default.post(name: NSNotification.Name(AppShortcutsPlugin.notificationName), object: nil,
                                        userInfo: [AppShortcutsPlugin.userInfoShortcutItemKey: item])
    }
}
