# Effect Schema as the Single Source of Truth and Daemon I/O Layer

We use `effect` (`Schema`) in a shared `@folio/schema` workspace package as the single source of truth for domain types, SQLite row decoding, HTTP API payloads, and MCP tool contracts, replacing `zod`. Inside `@folio/daemon`, fallible I/O boundaries (database, file storage, Calibre conversion, online metadata providers, and Kindle transport) are modeled as Effect services (`Context.Tag` / `Layer`) with typed errors, while `apps/desktop` remains plain React consuming decoded types and a typed HTTP client.

## Considered Options

- **Zod + plain async/await**: Simpler initial syntax, but leaves error channels untyped, encourages ad-hoc `as` casts at SQLite boundaries, and lacks built-in composable dependency injection (`Layer`) for swapping real vs fake adapters in tests.
- **Effect everywhere including React UI**: Adds unnecessary runtime and mental overhead to NitroUI React components with little benefit over a thin typed HTTP client.

## Consequences

- Every untrusted boundary (SQLite rows, HTTP JSON, MCP args, external API responses) is decoded through `@folio/schema` rather than cast with `as`.
- Daemon tests swap only external seams (`KindleTransport`, `MetadataFetcher`, `CalibreConverter`) via Effect `Layer`s while exercising real `:memory:` SQLite and HTTP/MCP routers.
