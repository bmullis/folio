# 03: Reading Progress persistence & EPUB/PDF reader serving API

**What to build:** Persist per-Book **Reading Progress** in SQLite (exposed via HTTP, `Book`, and MCP) and serve managed PDF files and EPUB manifests/resources safely over HTTP for the built-in macOS reader.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `@folio/schema` defines `ReadingProgress`, `UpdateReadingProgressInput`, `EpubManifest`, `EpubSpineItem`, and `EpubTocItem`, and adds optional `readingProgress: ReadingProgress | null` to `Book`
- [ ] `LibraryRepo` adds idempotent `reading_progress` table, hydrates `readingProgress` onto `Book`, and supports `getReadingProgress` / `upsertReadingProgress` (auto-transitioning `unread` -> `reading` when progress is recorded)
- [ ] HTTP daemon exposes `GET /api/books/:id/progress`, `PUT /api/books/:id/progress`, `GET /api/books/:id/formats/:format/file` (confined inside `booksDir` with proper `Content-Type`), `GET /api/books/:id/epub/manifest`, and `GET /api/books/:id/epub/resource/*` (strictly confined inside the EPUB archive, rejecting `..`/absolute traversal)
- [ ] Behavior tests verify progress persistence, `unread` -> `reading` auto-transition, PDF/EPUB file streaming, EPUB manifest/TOC parsing, resource serving, and path-traversal rejection against real fixtures
