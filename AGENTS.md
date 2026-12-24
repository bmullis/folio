# Folio

Folio is an open-source, native macOS book library manager built with NitroUI Desktop, Bun, SQLite FTS5, Effect, MCP, and wireless/USB Kindle sync.

## Architecture & Conventions

- **Monorepo**: Bun workspaces (`packages/schema`, `packages/daemon`, `apps/desktop`).
- **Strict TypeScript**: All packages extend a shared strict TypeScript configuration (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `noImplicitOverride`). Avoid `as` type assertions and `!` non-null assertions; validate untrusted boundaries with `effect` `Schema`.
- **Schema single source of truth**: Shared domain models, HTTP API contracts, MCP payloads, and SQLite row decoders live in `@folio/schema` using `effect` (`Schema`).
- **Daemon seams**: `@folio/daemon` uses Effect services (`Context.Tag` / `Layer`) and typed errors for fallible I/O (SQLite, filesystem storage, Calibre CLI conversion, online metadata providers, Kindle USB/SSH transport).
- **Desktop app**: `apps/desktop` is a macOS-only NitroUI React app consuming `@folio/schema` types and a typed HTTP client. See `apps/desktop/AGENTS.md` for NitroUI macOS rules.
- **Open-source hygiene**: Never hardcode personal device names, LAN IPs, MAC addresses, credentials, or local user paths.

## Verification

Before committing or marking a ticket done:
- Run `bun run typecheck`
- Run `bun test`

## Development & Review Workflow (Orca)

For each feature, bug fix, or PR targeting `main`:
1. Create a **top-level Orca worktree** (`--worktree new-top-level`) and dispatch an `antigravity` worker agent of the appropriate model/thinking level, instructing it how to report status back (`worker_done` with branch, commit SHA, and verification results, or `ask` if blocked).
2. When the worker finishes, spawn an `antigravity` **review agent** in that worktree to review the changes (standards + spec); loop findings back to the worker until approved.
3. Once review is satisfied, generate a **QA checklist** scoped to the touchpoints and blast radius of the change, and spawn an `antigravity` **QA agent** to execute automated QA against that checklist.
4. Once QA passes and CI is green, open the PR and merge.

## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
