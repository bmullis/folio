import AppKit
import FolioDaemon
import Foundation
import NitroUIApp

@MainActor
final class AppDelegate: NitroUIAppDelegate {
  override var windowTitle: String { "Folio" }
  override var defaultContentSize: CGSize { CGSize(width: 1260, height: 800) }

  override func registerAppModules() {
    FolioDaemonBridge.shared.register(supervisor: DaemonSupervisor.shared)
    nitroUIRegisterAppModules()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    #if DEBUG
      registerDevLoader()
    #endif
    super.applicationDidFinishLaunching(notification)
    // A `nitro-ui-macos test` run stays in the background and does not auto-spawn the daemon.
    if Self.isTestRun == false {
      DaemonSupervisor.shared.startIfNeeded()
      NSApp.activate(ignoringOtherApps: true)
    }
  }

  override func applicationWillTerminate(_ notification: Notification) {
    DaemonSupervisor.shared.stopOwnedDaemon()
    super.applicationWillTerminate(notification)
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
