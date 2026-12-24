import AppKit
import Foundation
import NitroUIApp

@MainActor
final class AppDelegate: NitroUIAppDelegate {
  override var windowTitle: String { "Folio" }
  override var defaultContentSize: CGSize { CGSize(width: 1260, height: 800) }

  override func registerAppModules() {
    nitroUIRegisterAppModules()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    #if DEBUG
      registerDevLoader()
    #endif
    super.applicationDidFinishLaunching(notification)
    // A `nitro-ui-macos test` run stays in the background.
    if Self.isTestRun == false {
      NSApp.activate(ignoringOtherApps: true)
    }
  }
}

@main
struct desktopMain {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(NitroUIAppDelegate.isTestRun ? .accessory : .regular)
    let delegate = AppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
