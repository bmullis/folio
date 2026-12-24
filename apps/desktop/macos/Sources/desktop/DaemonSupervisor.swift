import FolioDaemon
import Foundation

/// Supervises the local `@folio/daemon` process for the macOS app.
///
/// On launch, probes `http://127.0.0.1:4747/health`:
/// - If a healthy daemon is already running, transitions to `.external` and never terminates it on quit.
/// - Otherwise resolves `bun` + `packages/daemon/src/daemon.ts`, spawns the daemon with output captured
///   to `~/Library/Logs/Folio/daemon.log`, restarts on unexpected crashes with capped exponential backoff
///   (1s, 2s, 4s; max 3 retries), and sends `SIGTERM` on `applicationWillTerminate`.
@MainActor
final class DaemonSupervisor: FolioDaemonSupervising {
  enum State: String {
    case idle
    case starting
    case running
    case external
    case restarting
    case failed
  }

  static let shared = DaemonSupervisor()

  private let maxRestarts = 3
  private let healthProbeTimeoutSeconds: TimeInterval = 1.5
  private let startupPollIntervalNanoseconds: UInt64 = 200_000_000
  private let startupMaxWaitSeconds: TimeInterval = 10.0

  private var state: State = .idle
  private var ownedProcess: Process?
  private var logFileHandle: FileHandle?
  private var lastError: String?
  private var restartCount: Int = 0
  private var isShuttingDown: Bool = false
  private var generation: UInt64 = 0
  private var activeTask: Task<Void, Never>?

  private let healthSession: URLSession

  var logFilePath: String {
    FolioDaemonBridge.defaultLogPath
  }

  private init() {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = healthProbeTimeoutSeconds
    config.timeoutIntervalForResource = healthProbeTimeoutSeconds + 0.5
    config.waitsForConnectivity = false
    self.healthSession = URLSession(configuration: config)
  }

  func currentSnapshot() -> FolioDaemonSnapshot {
    let pid: Int32?
    if let proc = ownedProcess, proc.isRunning {
      pid = proc.processIdentifier
    } else {
      pid = nil
    }
    let managed = (ownedProcess != nil) || state == .running || state == .starting || state == .restarting
    return FolioDaemonSnapshot(
      state: state.rawValue,
      managed: state == .external ? false : managed,
      pid: pid,
      logPath: logFilePath,
      lastError: lastError,
      restartCount: restartCount
    )
  }

  /// Starts daemon supervision if not already active. Safe to call from `applicationDidFinishLaunching`.
  func startIfNeeded() {
    guard !isShuttingDown else { return }
    switch state {
    case .starting, .running, .external, .restarting:
      return
    case .idle, .failed:
      break
    }

    generation &+= 1
    let currentGen = generation
    activeTask?.cancel()
    activeTask = Task { @MainActor [weak self] in
      guard let self else { return }
      await self.performStart(generation: currentGen, probeExternalFirst: true)
    }
  }

  /// Stops any owned daemon child (never touches `.external`), resets retry counter, and starts again.
  func restart() async -> FolioDaemonSnapshot {
    isShuttingDown = false
    generation &+= 1
    let currentGen = generation
    activeTask?.cancel()
    activeTask = nil

    await terminateOwnedProcessAndWait()

    restartCount = 0
    lastError = nil
    state = .idle

    await performStart(generation: currentGen, probeExternalFirst: true)
    return currentSnapshot()
  }

  /// Synchronous shutdown hook for `applicationWillTerminate`.
  /// Sends `SIGTERM` ONLY if `DaemonSupervisor` spawned the child process.
  func stopOwnedDaemon() {
    isShuttingDown = true
    generation &+= 1
    activeTask?.cancel()
    activeTask = nil

    if let process = ownedProcess {
      ownedProcess = nil
      process.terminationHandler = nil
      if process.isRunning {
        process.terminate()
      }
    }
    closeLogHandle()
  }

  // MARK: - Supervision Lifecycle

  private func performStart(generation expectedGen: UInt64, probeExternalFirst: Bool) async {
    guard !isShuttingDown, expectedGen == generation else { return }

    state = (restartCount > 0) ? .restarting : .starting
    if restartCount == 0 {
      lastError = nil
    }

    if probeExternalFirst {
      if await probeHealth() {
        guard !isShuttingDown, expectedGen == generation else { return }
        state = .external
        lastError = nil
        return
      }
      guard !isShuttingDown, expectedGen == generation else { return }
    }

    guard let bunURL = resolveBunExecutable() else {
      state = .failed
      lastError = "Could not locate `bun` executable. Install Bun or set FOLIO_BUN_PATH."
      return
    }

    guard let entry = resolveDaemonEntrypoint() else {
      state = .failed
      lastError = "Could not locate @folio/daemon entrypoint. Set FOLIO_DAEMON_ENTRY or run `bun run daemon`."
      return
    }

    let handle: FileHandle
    do {
      handle = try openLogFileHandle()
    } catch {
      state = .failed
      lastError = "Failed to open daemon log at \(logFilePath): \(error.localizedDescription)"
      return
    }

    closeLogHandle()
    logFileHandle = handle

    let process = Process()
    process.executableURL = bunURL
    process.arguments = ["run", entry.entryURL.path]
    process.currentDirectoryURL = entry.workingDirectoryURL
    process.environment = buildChildEnvironment(bunDirectory: bunURL.deletingLastPathComponent().path)
    process.standardOutput = handle
    process.standardError = handle

    process.terminationHandler = { [weak self] exited in
      let status = exited.terminationStatus
      let reason = exited.terminationReason
      Task { @MainActor [weak self] in
        self?.handleChildExit(generation: expectedGen, status: status, reason: reason)
      }
    }

    do {
      try process.run()
    } catch {
      process.terminationHandler = nil
      closeLogHandle()
      state = .failed
      lastError = "Failed to launch Folio daemon: \(error.localizedDescription)"
      return
    }

    ownedProcess = process

    let becameHealthy = await waitForHealth(generation: expectedGen, process: process)
    guard !isShuttingDown, expectedGen == generation else { return }

    if becameHealthy {
      state = .running
      lastError = nil
      return
    }

    // If the child already exited, handleChildExit owns the state transition / retry scheduling.
    if !process.isRunning {
      return
    }

    // Child is still running but never responded to /health within the timeout.
    await terminateOwnedProcessAndWait()
    state = .failed
    lastError = "Folio daemon did not respond to /health within \(Int(startupMaxWaitSeconds))s — check \(logFilePath)"
  }

  private func handleChildExit(
    generation expectedGen: UInt64,
    status: Int32,
    reason: Process.TerminationReason
  ) {
    guard !isShuttingDown, expectedGen == generation else { return }

    ownedProcess = nil
    closeLogHandle()

    if restartCount < maxRestarts {
      restartCount += 1
      let delaySeconds = 1 << (restartCount - 1) // 1s, 2s, 4s
      state = .restarting
      let reasonText = reason == .uncaughtSignal ? "signal \(status)" : "exit code \(status)"
      lastError = "Daemon exited unexpectedly (\(reasonText)); retrying in \(delaySeconds)s (attempt \(restartCount)/\(maxRestarts))..."

      activeTask?.cancel()
      activeTask = Task { @MainActor [weak self] in
        guard let self else { return }
        let nanos = UInt64(delaySeconds) * 1_000_000_000
        try? await Task.sleep(nanoseconds: nanos)
        guard !Task.isCancelled, !self.isShuttingDown, expectedGen == self.generation else { return }
        await self.performStart(generation: expectedGen, probeExternalFirst: true)
      }
    } else {
      state = .failed
      lastError = "Folio daemon failed after \(maxRestarts) restart attempts (exit \(status)) — check \(logFilePath)"
    }
  }

  private func terminateOwnedProcessAndWait() async {
    guard let process = ownedProcess else {
      closeLogHandle()
      return
    }
    ownedProcess = nil
    process.terminationHandler = nil
    if process.isRunning {
      process.terminate()
      let deadline = Date().addingTimeInterval(2.0)
      while process.isRunning && Date() < deadline {
        try? await Task.sleep(nanoseconds: 50_000_000)
      }
    }
    closeLogHandle()
  }

  // MARK: - Health Probing

  private func healthURL() -> URL? {
    let env = ProcessInfo.processInfo.environment
    let host = env["FOLIO_HOST"]?.trimmingCharacters(in: .whitespacesAndNewlines)
    let resolvedHost = (host?.isEmpty == false) ? (host ?? "127.0.0.1") : "127.0.0.1"
    let portStr = env["FOLIO_PORT"]?.trimmingCharacters(in: .whitespacesAndNewlines)
    let resolvedPort = portStr.flatMap(Int.init) ?? 4747
    var components = URLComponents()
    components.scheme = "http"
    components.host = resolvedHost
    components.port = resolvedPort
    components.path = "/health"
    return components.url
  }

  private func probeHealth() async -> Bool {
    guard let url = healthURL() else { return false }
    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.timeoutInterval = healthProbeTimeoutSeconds
    do {
      let (_, response) = try await healthSession.data(for: request)
      guard let httpResponse = response as? HTTPURLResponse else {
        return false
      }
      return httpResponse.statusCode == 200
    } catch {
      return false
    }
  }

  private func waitForHealth(generation expectedGen: UInt64, process: Process) async -> Bool {
    let deadline = Date().addingTimeInterval(startupMaxWaitSeconds)
    while Date() < deadline {
      guard !Task.isCancelled, !isShuttingDown, expectedGen == generation else {
        return false
      }
      if !process.isRunning {
        return false
      }
      if await probeHealth() {
        return true
      }
      try? await Task.sleep(nanoseconds: startupPollIntervalNanoseconds)
    }
    return false
  }

  // MARK: - Binary, Entrypoint & Log Resolution

  private func resolveBunExecutable() -> URL? {
    let fm = FileManager.default
    let env = ProcessInfo.processInfo.environment
    var candidates: [String] = []

    if let envPath = env["FOLIO_BUN_PATH"], !envPath.isEmpty {
      candidates.append(expandTilde(envPath))
    }

    candidates.append("/opt/homebrew/bin/bun")
    candidates.append("/usr/local/bin/bun")
    candidates.append(
      fm.homeDirectoryForCurrentUser
        .appendingPathComponent(".bun/bin/bun")
        .path
    )

    if let pathVar = env["PATH"] {
      for dir in pathVar.split(separator: ":") where !dir.isEmpty {
        candidates.append(URL(fileURLWithPath: String(dir)).appendingPathComponent("bun").path)
      }
    }

    for candidate in candidates {
      if fm.isExecutableFile(atPath: candidate) {
        return URL(fileURLWithPath: candidate)
      }
    }
    return nil
  }

  private struct ResolvedEntrypoint {
    let entryURL: URL
    let workingDirectoryURL: URL
  }

  private func resolveDaemonEntrypoint() -> ResolvedEntrypoint? {
    let fm = FileManager.default
    let env = ProcessInfo.processInfo.environment

    if let envEntry = env["FOLIO_DAEMON_ENTRY"], !envEntry.isEmpty {
      let expanded = expandTilde(envEntry)
      if fm.fileExists(atPath: expanded) {
        let url = URL(fileURLWithPath: expanded)
        return ResolvedEntrypoint(
          entryURL: url,
          workingDirectoryURL: inferWorkingDirectory(for: url)
        )
      }
    }

    if let resourceURL = Bundle.main.resourceURL {
      let bundledCandidates = [
        resourceURL.appendingPathComponent("daemon/daemon.ts"),
        resourceURL.appendingPathComponent("packages/daemon/src/daemon.ts"),
      ]
      for candidate in bundledCandidates where fm.fileExists(atPath: candidate.path) {
        return ResolvedEntrypoint(
          entryURL: candidate,
          workingDirectoryURL: inferWorkingDirectory(for: candidate)
        )
      }
    }

    var searchRoots: [URL] = []
    if let execURL = Bundle.main.executableURL {
      searchRoots.append(execURL.deletingLastPathComponent())
    }
    searchRoots.append(Bundle.main.bundleURL)
    searchRoots.append(URL(fileURLWithPath: fm.currentDirectoryPath, isDirectory: true))

    for root in searchRoots {
      var current = root.standardizedFileURL
      for _ in 0..<12 {
        let candidate = current.appendingPathComponent("packages/daemon/src/daemon.ts")
        if fm.fileExists(atPath: candidate.path) {
          return ResolvedEntrypoint(entryURL: candidate, workingDirectoryURL: current)
        }
        let parent = current.deletingLastPathComponent()
        if parent.path == current.path {
          break
        }
        current = parent
      }
    }

    return nil
  }

  private func inferWorkingDirectory(for entryURL: URL) -> URL {
    let standardized = entryURL.standardizedFileURL
    let parent = standardized.deletingLastPathComponent()
    // If entry is `<repo>/packages/daemon/src/daemon.ts`, use `<repo>` as cwd.
    if parent.lastPathComponent == "src" {
      let daemonDir = parent.deletingLastPathComponent()
      let packagesDir = daemonDir.deletingLastPathComponent()
      if daemonDir.lastPathComponent == "daemon" && packagesDir.lastPathComponent == "packages" {
        return packagesDir.deletingLastPathComponent()
      }
    }
    return parent
  }

  private func buildChildEnvironment(bunDirectory: String) -> [String: String] {
    var env = ProcessInfo.processInfo.environment
    let existingPath = env["PATH"] ?? ""
    var pathParts = existingPath.split(separator: ":").map(String.init)
    for required in [bunDirectory, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
      if !pathParts.contains(required) {
        pathParts.append(required)
      }
    }
    env["PATH"] = pathParts.joined(separator: ":")
    return env
  }

  private func openLogFileHandle() throws -> FileHandle {
    let fm = FileManager.default
    let logURL = URL(fileURLWithPath: logFilePath)
    let logDir = logURL.deletingLastPathComponent()
    try fm.createDirectory(at: logDir, withIntermediateDirectories: true)

    if !fm.fileExists(atPath: logURL.path) {
      fm.createFile(atPath: logURL.path, contents: nil)
    }

    let handle = try FileHandle(forWritingTo: logURL)
    try handle.seekToEnd()
    let timestamp = ISO8601DateFormatter().string(from: Date())
    if let header = "\n--- [Folio DaemonSupervisor] Starting daemon at \(timestamp) ---\n".data(using: .utf8) {
      try handle.write(contentsOf: header)
    }
    return handle
  }

  private func closeLogHandle() {
    if let handle = logFileHandle {
      try? handle.close()
      logFileHandle = nil
    }
  }

  private func expandTilde(_ path: String) -> String {
    if path == "~" {
      return FileManager.default.homeDirectoryForCurrentUser.path
    }
    if path.hasPrefix("~/") {
      return FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent(String(path.dropFirst(2)))
        .path
    }
    return path
  }
}
