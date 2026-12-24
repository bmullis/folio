# Contributing to Folio

Thank you for your interest in contributing to Folio!

## Getting Started

1. Install [Bun](https://bun.sh/).
2. Clone the repository and install workspace dependencies from the repo root:
   ```bash
   bun install
   ```
3. Verify your environment:
   ```bash
   bun run typecheck
   bun test
   ```

## Workspace Structure

- `packages/schema` (`@folio/schema`): Single source of truth for domain entities, HTTP/MCP request and response payloads, and tagged domain errors using `effect` (`Schema`).
- `packages/daemon` (`@folio/daemon`): Local Bun daemon, SQLite FTS5 persistence, Effect services (`Context.Tag` / `Layer`), HTTP router, and stdio MCP server.
- `apps/desktop`: Native macOS NitroUI React application consuming `@folio/schema` types.

## Coding Standards

### Strict TypeScript

All workspace packages extend the shared root `tsconfig.base.json`, which enables:

- `strict`
- `noUncheckedIndexedAccess`
- `exactOptionalPropertyTypes`
- `verbatimModuleSyntax`
- `noImplicitOverride`

> **Note for `apps/desktop`**: `nitro-ui` 0.6.x publishes raw `.ts`/`.tsx` source files as its `types` entrypoint, which `skipLibCheck` does not skip and which currently do not pass `exactOptionalPropertyTypes`. `apps/desktop/tsconfig.json` inherits all other strict checks from `tsconfig.base.json` and overrides only `exactOptionalPropertyTypes: false` until upstream NitroUI types support it.

### Schema-First Boundaries

- Avoid `as` type assertions and `!` non-null assertions.
- Validate all untrusted boundaries (SQLite rows, HTTP JSON bodies, query parameters, MCP tool arguments, external API responses) through `@folio/schema`.
- Do not add `zod` or other duplicate validation libraries; use `effect` (`Schema`).

### Domain Language & ADRs

- Use the canonical terminology in [GLOSSARY.md](GLOSSARY.md) (e.g., `Library`, `Book`, `Book Format`, `Cover`, `Collection`, `Device Profile`, `Clipping`, `Highlight`).
- Architectural decisions are documented in [docs/adr/](docs/adr/).

### Testing

- Write behavior-focused tests through public module interfaces (e.g., `@folio/schema` encode/decode round-trips and rejection cases, daemon services and HTTP/MCP routers against `:memory:` SQLite with fake Effect `Layer`s for external I/O).
- Run `bun run typecheck` and `bun test` before opening a pull request.

## Open-Source Hygiene

Never commit:

- Personal device names, LAN IP addresses, or MAC addresses
- SSH keys, passwords, API tokens, or `.env` files
- Hardcoded local user paths (such as `/Users/<name>/...`)
- Copyrighted ebooks or personal reading libraries/clippings

Use generic placeholders (e.g., `My E-Reader`, `example.org`, `/tmp/...`) in tests and documentation.
