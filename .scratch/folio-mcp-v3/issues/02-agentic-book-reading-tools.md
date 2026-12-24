# 02: Agentic Book reading tools (TOC & paginated chapter text)

**What to build:** Allow AI assistants to inspect a Book's EPUB Table of Contents (`folio_get_book_toc`) and read bounded, clean plain-text chapter slices (`folio_read_book_chapter` with `offset` and `maxChars` pagination) so agents can produce spoiler-free recaps, answer questions, and cross-reference Kindle Highlights without overflowing their context window.

**Blocked by:** 01: Full LibraryService MCP tool parity

**Status:** ready-for-agent

- [ ] `@folio/schema` defines `McpReadBookChapterInput` (`bookId`, optional `chapterIndex` or `href`, `offset`, `maxChars` default 12000 / max 50000) and `McpReadBookChapterOutput` (`bookId`, `chapterIndex`, `totalChapters`, `href`, `title`, `text`, `offset`, `totalChars`, `truncated`, `nextOffset`)
- [ ] `LibraryService.readBookChapter` extracts chapter XHTML safely via `EpubExtractor`, strips `<script>`/`<style>`/tags into clean readable plain text with decoded entities, applies `offset`/`maxChars` pagination, and returns a clear typed error when the Book has no EPUB format or an out-of-range chapter
- [ ] `mcp-server.ts` exposes `folio_get_book_toc` and `folio_read_book_chapter` with `readOnlyHint: true`, `outputSchema`, and `structuredContent`
- [ ] `InMemoryTransport` tests verify TOC retrieval, chapter reading by index and by href, pagination (`truncated: true` + `nextOffset` continuation), `<script>`/`<style>` stripping, and non-EPUB/out-of-range error handling
