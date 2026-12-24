# Folio MCP Wave (V3) Spec — First-Class Agent Capabilities

**Status:** ready-for-agent

## Problem Statement

Folio's native macOS UI is polished, but like Calibre, day-to-day book library maintenance (importing downloaded ebooks, enriching missing metadata & covers, organizing tags and collections, pulling Kindle clippings, syncing reading lists to a Kindle, or summarizing chapters) shouldn't require opening a GUI. Today Folio's MCP server only exposes 10 basic tools (no `resources`, no `prompts`, no book/folder/Calibre ingestion, no `applyMetadata`, no clippings import, no device profile config, no reading progress/chapter reading, and no bulk audit/update tools).

## Solution

Upgrade Folio's stdio MCP server (`@folio/schema` + `@folio/daemon`) into a first-class autonomous agent interface covering 100% of `LibraryService` plus agent-native reading, library hygiene, MCP Resources (`folio://...`), and MCP Prompts:
1. **Full `LibraryService` Tool Parity**: Import single ebook or directory (`dryRun` supported), create/delete Book, apply `MetadataCandidate` + Cover, Calibre preview & import, import/delete Kindle Clippings, get/update `DeviceProfile`, and update `ReadingProgress`.
2. **Agentic Book Reading**: `folio_get_book_toc` and `folio_read_book_chapter` returning clean, XHTML-stripped, paginated plain text (default 12,000 chars, max 50,000 chars with `offset`/`nextOffset`) so agents can give spoiler-free recaps, answer questions, or cross-reference Kindle Highlights without blowing up their context window.
3. **Bulk & Library Hygiene Tools**: `folio_audit_library` (one-shot diagnostic of missing covers, missing descriptions/ISBNs/tags, unlinked highlights, and unsynced `reading` books) and `folio_batch_update_books` (up to 100 Books per call with per-book partial-result reporting).
4. **MCP Resources, Prompts & Host Docs**: Expose `folio://` static resources & resource templates (`resources/list`, `resources/templates/list`, `resources/read`), 4 reusable workflow prompts (`triage_library`, `kindle_sync_session`, `summarize_highlights`, `reading_recap`), and one-paste MCP host configuration snippets in `README.md`.

## User Stories

1. As an AI agent user, I want to tell my assistant "import `~/Downloads/dune.epub` and tag it Sci-Fi" so that I never have to open the desktop UI to ingest new books.
2. As an AI agent user, I want to tell my assistant "preview and import everything in `~/Downloads/ebooks`" (with `dryRun` support) so that bulk downloads are ingested cleanly with SHA-256 deduplication.
3. As an AI agent user, I want my assistant to preview and import an existing Calibre library (`metadata.db`) over MCP.
4. As an AI agent user, I want my assistant to search online metadata AND apply the best candidate + download its Cover (`folio_apply_metadata`) autonomously.
5. As an AI agent user, I want my assistant to create or delete Books (`folio_create_book`, `folio_delete_book`) with proper `destructiveHint` annotations.
6. As an AI agent user, I want my assistant to pull my latest `My Clippings.txt` from my Kindle (or raw text) and delete unwanted Highlights over MCP.
7. As an AI agent user, I want my assistant to inspect and update my Kindle `DeviceProfile` settings over MCP.
8. As an AI agent user, I want my assistant to update my `ReadingProgress` and inspect a Book's EPUB Table of Contents (`folio_get_book_toc`) and read bounded chapter text (`folio_read_book_chapter`) so it can give me spoiler-free recaps or answer questions about what I've read so far.
9. As an AI agent user, I want my assistant to audit my entire Library in one call (`folio_audit_library`) and apply bulk tag/status/collection edits (`folio_batch_update_books`) without dozens of sequential tool calls.
10. As an MCP host user (Claude Desktop, Cursor, Codex, Antigravity), I want to attach `folio://library/facets`, `folio://books/{id}`, `folio://books/{id}/highlights`, `folio://books/{id}/toc`, and `folio://device/status` as MCP Resources and invoke built-in MCP Prompts (`triage_library`, `kindle_sync_session`, `summarize_highlights`, `reading_recap`).

## Implementation Decisions

- **Schema Single Source of Truth (`packages/schema/src/mcp.ts`)**: Define Effect Schemas for every new MCP tool input/output so every tool has strict `inputSchema`, `outputSchema`, `structuredContent`, and zero `as` casts or `!` non-null assertions.
- **Core Service Reuse (`packages/daemon/src/library-service.ts`)**: Keep all business logic in `LibraryService` (adding clean methods for `importFolder`, `auditLibrary`, `batchUpdateBooks`, and `readBookChapter` with XHTML->plain-text stripping & `offset`/`maxChars` pagination) so both MCP and future HTTP/CLI callers share the same deep module.
- **Bounded Context & Safety Guardrails**:
  - `folio_read_book_chapter`: strips `<script>`/`<style>`/tags, normalizes whitespace, defaults to `maxChars = 12000` (clamped 500–50000), returns `{ bookId, chapterIndex, totalChapters, href, title, text, offset, totalChars, truncated, nextOffset }`.
  - `folio_import_folder`: scans a local directory (optionally `recursive`, default `false`) for supported ebook extensions (`.epub`, `.pdf`, `.azw3`, `.mobi`, `.kfx`), supports `dryRun: true`, deduplicates by SHA-256, and returns per-file `{ imported, skippedDuplicates, failed, files }`.
  - `folio_batch_update_books`: caps `bookIds` at 100 items, validates update payload once, applies per-Book returning `{ updated, failed, errors }`.
  - All tools declare accurate MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
- **MCP Resources & Prompts (`packages/daemon/src/mcp-server.ts`)**:
  - Upgrade server `capabilities` to `{ tools: {}, resources: {}, prompts: {} }`.
  - Static resources: `folio://library/facets`, `folio://library/audit`, `folio://device/status`, `folio://device/profile`.
  - Resource templates: `folio://books/{bookId}`, `folio://books/{bookId}/highlights`, `folio://books/{bookId}/toc`.
  - Prompts: `triage_library`, `kindle_sync_session`, `summarize_highlights` (optional `bookId` or `tag`), `reading_recap` (`bookId`).
- **Docs (`README.md`)**: Add clear, copy-pasteable MCP client setup instructions (Claude Desktop, Cursor, Codex, Antigravity) with zero personal paths.

## Testing Decisions

- Test all new tools, resources, resource templates, and prompts end-to-end through `@modelcontextprotocol/sdk`'s `InMemoryTransport` + `Client` against real `:memory:` SQLite, temp-dir `FileStorage`, real minimal EPUB/Calibre fixtures, and fake `MetadataFetcher`/`CalibreConverter`/`KindleTransport` Layers.
- Verify live `bun run mcp` subprocess via `StdioClientTransport` advertises `tools`, `resources`, and `prompts` with zero stdout pollution.

## Out of Scope

- Streamable HTTP `/mcp` transport on port 4747 (can be added later if remote/web MCP clients are needed)
- PDF full-text extraction inside `folio_read_book_chapter` (V3 focuses on EPUB chapter text; PDFs return a clear typed error explaining EPUB is required)
