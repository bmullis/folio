# 05: Swift DaemonSupervisor in AppDelegate & FolioDaemon native bridge

**What to build:** Make Folio a turnkey single-click macOS app by adding smart `@folio/daemon` supervision in Swift `AppDelegate` (reusing an existing healthy daemon or auto-spawning one with log capture and crash recovery) and surfacing live supervision state + restart in `ConnectionBanner`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `DaemonSupervisor` in `apps/desktop/macos/Sources/desktop/` checks `http://127.0.0.1:4747/health` on launch; if healthy, attaches without spawning a duplicate and never terminates the external daemon on quit
- [ ] When no daemon is running, `DaemonSupervisor` locates `bun` + `@folio/daemon` entrypoint, spawns it, streams stdout/stderr to `~/Library/Logs/Folio/daemon.log`, auto-restarts on unexpected crash with capped exponential backoff (max 3 attempts), and sends `SIGTERM` on `applicationWillTerminate`
- [ ] App-local NitroUI native module `apps/desktop/Modules/FolioDaemon` exposes `getDaemonStatus()`, `restartDaemon()`, and `getLogPath()` to JS
- [ ] `ConnectionBanner` displays live supervision state (`starting`, `running`, `restarting`, `external`, `failed`), log path hint on failure, and a one-click "Restart Daemon" button
- [ ] Unit tests, `bun run typecheck`, `bun run macos:prepare`, and `bun run desktop:build` pass
