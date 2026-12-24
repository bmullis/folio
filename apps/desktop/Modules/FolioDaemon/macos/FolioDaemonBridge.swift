internal import Foundation

/// Snapshot of daemon supervision state shared between AppDelegate's `DaemonSupervisor`
/// and the `FolioDaemon` Nitro native module.
public struct FolioDaemonSnapshot: Sendable {
  public let state: String
  public let managed: Bool
  public let pid: Int32?
  public let logPath: String
  public let lastError: String?
  public let restartCount: Int

  public init(
    state: String,
    managed: Bool,
    pid: Int32?,
    logPath: String,
    lastError: String?,
    restartCount: Int
  ) {
    self.state = state
    self.managed = managed
    self.pid = pid
    self.logPath = logPath
    self.lastError = lastError
    self.restartCount = restartCount
  }
}

/// Protocol implemented by `DaemonSupervisor` in the macOS executable target and
/// registered with `FolioDaemonBridge` at launch.
@MainActor
public protocol FolioDaemonSupervising: AnyObject {
  func currentSnapshot() -> FolioDaemonSnapshot
  func restart() async -> FolioDaemonSnapshot
  var logFilePath: String { get }
}

/// Process-wide bridge connecting `HybridFolioDaemon` to `AppDelegate`'s `DaemonSupervisor`.
@MainActor
public final class FolioDaemonBridge {
  public static let shared = FolioDaemonBridge()

  private weak var supervisor: (any FolioDaemonSupervising)?

  private init() {}

  public nonisolated static var defaultLogPath: String {
    FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent("Library", isDirectory: true)
      .appendingPathComponent("Logs", isDirectory: true)
      .appendingPathComponent("Folio", isDirectory: true)
      .appendingPathComponent("daemon.log", isDirectory: false)
      .path
  }

  public func register(supervisor: any FolioDaemonSupervising) {
    self.supervisor = supervisor
  }

  public func snapshot() -> FolioDaemonSnapshot {
    if let supervisor = self.supervisor {
      return supervisor.currentSnapshot()
    }
    return FolioDaemonSnapshot(
      state: "idle",
      managed: false,
      pid: nil,
      logPath: Self.defaultLogPath,
      lastError: nil,
      restartCount: 0
    )
  }

  public func restart() async -> FolioDaemonSnapshot {
    guard let supervisor = self.supervisor else {
      return FolioDaemonSnapshot(
        state: "failed",
        managed: false,
        pid: nil,
        logPath: Self.defaultLogPath,
        lastError: "DaemonSupervisor is not registered.",
        restartCount: 0
      )
    }
    return await supervisor.restart()
  }

  public func logPath() -> String {
    return self.supervisor?.logFilePath ?? Self.defaultLogPath
  }
}
