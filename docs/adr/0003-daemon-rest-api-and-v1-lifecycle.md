# Explicit Daemon Lifecycle over Typed Local REST API in V1

In V1, `@folio/daemon` runs as an explicitly started local Bun HTTP server (`127.0.0.1:4747`) exposing typed REST JSON endpoints validated with `@folio/schema`, alongside a stdio MCP server sharing the same core library services. The NitroUI macOS desktop app connects over HTTP with a health check and reconnect banner rather than spawning or supervising the daemon from Swift.

## Considered Options

- **Swift AppDelegate auto-spawning the Bun daemon**: Better end-user turnkey experience, but couples native macOS process management, sandboxing, and crash recovery into V1 before core library features stabilize. Deferred to post-V1.
- **`@effect/rpc` instead of REST JSON**: Tighter RPC coupling, but harder to inspect with `curl`, debug externally, or integrate with third-party scripts and tools.

## Consequences

- The HTTP API is directly testable, scriptable, and inspectable without the macOS UI running.
- The desktop app must gracefully surface a disconnected state when the daemon is not running.
