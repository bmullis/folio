# 01: Full LibraryService MCP tool parity

**What to build:** Bring Folio's MCP server to full feature parity with `LibraryService` by exposing ingestion (single file, folder with `dryRun`, Calibre preview/import), Book creation & deletion, online metadata application + Cover download, Kindle clippings import & highlight deletion, Device Profile get/update, and Reading Progress updates — all backed by `@folio/schema` and `LibraryService`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `@folio/schema` defines strict Effect Schemas for all new MCP tool inputs and outputs (including `folio_import_folder` with `dirPath`, `recursive`, `dryRun`, `tags`, `collectionIds`)
- [ ] `LibraryService` exposes `importFolder` scanning supported ebook extensions (`.epub`, `.pdf`, `.azw3`, `.mobi`, `.kfx`), supporting `dryRun: true`, deduplicating by SHA-256, and reporting `{ imported, skippedDuplicates, failed, dryRun, files }`
- [ ] `mcp-server.ts` exposes `folio_import_book`, `folio_import_folder`, `folio_create_book`, `folio_delete_book`, `folio_apply_metadata`, `folio_preview_calibre_import`, `folio_import_calibre`, `folio_import_clippings`, `folio_delete_highlight`, `folio_get_device_profile`, `folio_update_device_profile`, and `folio_update_reading_progress` with accurate MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), `outputSchema`, and `structuredContent`
- [ ] `InMemoryTransport` tests verify every new tool (happy path + validation/not-found `isError: true` handling) against `:memory:` SQLite, temp-dir `FileStorage`, real EPUB/Calibre fixtures, and fake external Layers
