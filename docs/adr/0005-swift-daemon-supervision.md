# Smart Swift AppDelegate Supervision of @folio/daemon

In V2, `apps/desktop/macos/Sources/desktop/main.swift` (`AppDelegate`) checks `http://127.0.0.1:4747/health` on launch. If a healthy `@folio/daemon` is already running (e.g., started by a developer or external service), Folio attaches to it without spawning a duplicate; otherwise `AppDelegate` spawns `@folio/daemon`, captures stdout/stderr to `~/Library/Logs/Folio/daemon.log`, restarts on unexpected crash with capped exponential backoff, and sends `SIGTERM` on `applicationWillTerminate`. This supersedes the V1 manual-only lifecycle note in ADR-0003 while keeping the REST API contract unchanged.

## Considered Options

- **Private ephemeral-port daemon per app instance**: Prevents CLI tools and the MCP server from sharing the same local HTTP endpoint cleanly.
- **macOS LaunchAgent plist**: Requires background login-item installation and user consent prompts even for casual testing.

## Consequences

- Opening `Folio.app` works out of the box with zero terminal commands while remaining 100% compatible with `bun run daemon` during development.
- `AppDelegate` must never kill an externally started daemon it did not spawn.
