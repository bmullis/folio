internal import Foundation
internal import NitroModules

final class HybridFolioDaemon: HybridFolioDaemonSpec {
  static func getDaemonStatus() throws -> any Promise<DaemonSupervisorStatus> {
    return .async {
      let snapshot = await MainActor.run {
        FolioDaemonBridge.shared.snapshot()
      }
      return Self.toStatus(snapshot)
    }
  }

  static func restartDaemon() throws -> any Promise<DaemonSupervisorStatus> {
    return .async {
      let snapshot = await FolioDaemonBridge.shared.restart()
      return Self.toStatus(snapshot)
    }
  }

  static func getLogPath() throws -> String {
    if Thread.isMainThread {
      return MainActor.assumeIsolated {
        FolioDaemonBridge.shared.logPath()
      }
    }
    return FolioDaemonBridge.defaultLogPath
  }

  private static func toStatus(_ snapshot: FolioDaemonSnapshot) -> DaemonSupervisorStatus {
    let state = DaemonSupervisorState(fromString: snapshot.state) ?? .idle
    return DaemonSupervisorStatus(
      state: state,
      managed: snapshot.managed,
      logPath: snapshot.logPath,
      lastError: snapshot.lastError,
      restartCount: Double(snapshot.restartCount)
    )
  }
}
