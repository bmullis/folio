# 03: Bulk & Library hygiene tools (audit & batch update)

**What to build:** Give AI assistants a one-shot `folio_audit_library` diagnostic tool (surfacing missing covers, missing metadata/tags, unlinked highlights, and unsynced `reading` books) and `folio_batch_update_books` (updating up to 100 Books in a single call with per-book partial-result reporting).

**Blocked by:** 01: Full LibraryService MCP tool parity

**Status:** ready-for-agent

- [ ] `@folio/schema` defines `LibraryAuditReport`, `McpBatchUpdateBooksInput` (`bookIds` 1–100 + update fields), and `McpBatchUpdateBooksOutput` (`updated`, `failed`, `books`, `errors`)
- [ ] `LibraryService.auditLibrary` computes books missing covers, missing descriptions, missing ISBNs, missing tags, unlinked highlights count/ids, and unsynced `reading` books
- [ ] `LibraryService.batchUpdateBooks` applies updates across up to 100 Books, collecting per-Book failures (e.g. missing Book ID) without aborting valid Books
- [ ] `mcp-server.ts` exposes `folio_audit_library` and `folio_batch_update_books` with accurate annotations, `outputSchema`, and `structuredContent`, verified via `InMemoryTransport` tests
