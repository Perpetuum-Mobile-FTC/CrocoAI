# CrocoAI mobile apps (Capacitor 7)

Native shell for iOS and Android that loads the live site (`server.url` = `https://crocoai.perpetuummobile.tech`)
and adds the native plugins the SPA bridge (`app/public/js/native.js`) calls through `window.Capacitor.Plugins`.
Design: `docs/design-aplicatii-mobile.md`. There is no web bundle: `www/index.html` is only the offline page
(`server.errorPath`), shown when the site cannot be reached.

| Plugin (`Capacitor.Plugins.<name>`) | Package | Platforms |
|---|---|---|
| `App` | `@capacitor/app` | both |
| `Browser` | `@capacitor/browser` | both |
| `Filesystem` | `@capacitor/filesystem` | both |
| `PushNotifications` | `@capacitor/push-notifications` | iOS only (APNs). Excluded on Android via `android.includePlugins`: it pulls in Firebase |
| `Badge` | `@capawesome/capacitor-badge` | both |
| `AppShortcuts` | `@capawesome/capacitor-app-shortcuts` | both (`click` → `{ shortcutId: "scan" }`) |
| `BiometricAuthNative` | `@aparajita/capacitor-biometric-auth` | both. The native name is `BiometricAuthNative`, its method is `internalAuthenticate` |
| `CrocoPush`, `CrocoRecorder` | local plugins (Tasks 11, 12) | Android / both |

No Firebase or Google services anywhere: the `google-services` Gradle plugin was removed from the template.

## iOS (local, Xcode 27)

```sh
cd mobile && npm ci
npx cap sync ios                 # runs pod install
npm run build:ios                # simulator build -> build/ios (gitignored)
open ios/App/App.xcworkspace     # run / archive from Xcode
```

TestFlight: `scripts/build-ios.sh` (archive + export, `ios/exportOptions.plist`) and `scripts/upload-ios.sh`, both need
`ASC_ISSUER_ID` (see `docs/aplicatii-mobile.md`).

- **CocoaPods, not SPM:** `@aparajita/capacitor-biometric-auth` 9.x has no `Package.swift`, so Swift Package Manager
  would drop it. CocoaPods comes from Homebrew (`brew install cocoapods`). `ios/App/Pods` is gitignored; `Podfile.lock`
  is committed.
- Deployment target is iOS 15.0, the lowest Xcode 27 accepts (the Podfile `post_install` raises the pods too).
- **UIScene life cycle:** apps built with the iOS 27 SDK must use scenes, and the Capacitor 7 template doesn't.
  `SceneDelegate.swift` and `UIApplicationSceneManifest` in Info.plist load `Main.storyboard`. The scene delegate
  forwards URL opens, universal links and quick actions to Capacitor.
- `MainViewController` (the storyboard root, a `CAPBridgeViewController`) grants getUserMedia camera/microphone
  (used by `/scaneaza`) only to `https://crocoai.perpetuummobile.tech`. Capacitor's own handler grants them to any origin.
- Quick action `scan` "Scanează prezența" is static (`UIApplicationShortcutItems`). Push entitlement:
  `App/App.entitlements` (`aps-environment` = `production`). Team `RK92XXY52G`.

## Android (Docker on Junioru, nothing installed on the Mac)

```sh
mobile/scripts/build-android.sh debug    # -> mobile/dist/app-debug.apk (gitignored)
```

The script rsyncs `mobile/` (without `node_modules`, `ios`, Gradle outputs) to `junioru:/mnt/Data/crocoai-mobile-build/`.
On first use it builds the `crocoai-android-builder:1` image from `android-builder/Dockerfile` (JDK 21, Android SDK 35,
Node 22). It then runs `npm ci && npx cap sync android && ./gradlew assembleDebug` in a container (as the host user, Gradle
cache in `.gradle-cache/`), prints `aapt dump badging` and copies the APK back. **After changing the Dockerfile, bump the
image tag** in the script (or `docker rmi` it on Junioru). `build-android.sh release` signs with the release keystore
(`~/.android-keys/crocoai-release.jks`, password in `CROCOAI_KEYSTORE_PASSWORD`); publishing is `scripts/release-android.sh`.
Build, release, TestFlight and the device checklist: `docs/aplicatii-mobile.md`.

- `minSdk 26`, `targetSdk 35`. `versionCode` / `versionName` come from `mobile/version.json` (bumped by `release-android.sh`).
- `MainActivity` grants WebView camera/microphone only to the CrocoAI origin, after the runtime permission. It also
  forwards a cold-start launcher-shortcut intent to the plugins, because the shortcuts plugin only listens to `onNewIntent`.
- Static launcher shortcut `scan`: `res/xml/shortcuts.xml` (extra `shortcutId`, read by the shortcuts plugin).

## Icons and splash screens

Drawn from `app/public/icons/favicon.svg` (`resources/*.svg`). To regenerate:
`scripts/generate-assets.sh` (needs `rsvg-convert` and ImageMagick).
