# Folio V2 Spec

**Status:** ready-for-agent

## Problem Statement

While Folio V1 delivers a full local Library, metadata enrichment, MCP server, Kindle sync, and native macOS browser, three daily-use friction points remain:
1. Readers migrating from Calibre have to import ebooks one by one instead of bringing over their existing Calibre `metadata.db` library (metadata, covers, series, ratings, tags, and formats) safely.
2. Launching Folio on macOS currently requires manually starting `bun run daemon` in a terminal first.
3. Readers cannot open and read their EPUB or PDF Books directly inside Folio or track their **Reading Progress** across sessions.

## Solution

Folio V2 adds three turnkey capabilities on top of the V1 architecture:
1. **One-click Calibre Library Importer**: Read-only scan of an existing Calibre `metadata.db` with a **Calibre Import Preview** (book/format/duplicate counts), followed by managed copy import into Folio's **Library** with SHA-256 deduplication and full metadata/cover/series/rating/tag preservation.
2. **Smart Swift Daemon Supervision**: `AppDelegate` automatically reuses an already-healthy daemon on `127.0.0.1:4747` or spawns and supervises `@folio/daemon` with log capture (`~/Library/Logs/Folio/daemon.log`), capped crash-restart backoff, and clean shutdown on quit, exposed to the React UI via a small native bridge.
3. **Built-in Native macOS EPUB & PDF Reader**: An app-local NitroUI native module (`Modules/FolioReader`) using Apple `PDFKit` (`PDFView`) for PDFs and sandboxed `WKWebView` for EPUBs, with **Reading Progress** persisted in SQLite (`GET/PUT /api/books/:id/progress`), automatic `unread -> reading` transition, theme/font-size/TOC controls for EPUB, and page jump/zoom for PDF.

## User Stories

1. As a Calibre user, I want to select my existing Calibre library folder and see a read-only **Calibre Import Preview** (total books, formats, tags, series, and already-imported SHA-256 duplicates), so that I know what will be imported before copying anything.
2. As a Calibre user, I want to confirm the import and have Folio copy my books and `cover.jpg` files into Folio's managed **Library** without ever modifying my original Calibre folder or `metadata.db`.
3. As a Calibre user, I want my Calibre authors, series, series index, ratings (converted from Calibre's 0–10 scale to Folio's 0–5 stars), publisher, published date, ISBN, description, and tags preserved accurately.
4. As a Calibre user, I want re-running an import from the same Calibre folder to skip duplicate Book Formats by SHA-256 and report `{ imported, skippedDuplicates, failed }` clearly.
5. As a macOS user, I want launching `Folio.app` to automatically start `@folio/daemon` when it isn't already running, so that Folio works as a single-click native app with no terminal required.
6. As a developer, I want `Folio.app` to reuse an already-running daemon on `127.0.0.1:4747` without spawning a duplicate or killing my dev daemon on quit.
7. As a macOS user, I want an auto-spawned daemon to recover automatically from an unexpected crash (with capped backoff), write logs to `~/Library/Logs/Folio/daemon.log`, and stop cleanly when I quit Folio.
8. As a macOS user, I want the desktop connection banner to show live daemon supervision state (`starting`, `running`, `restarting`, `external`, `failed`) with a one-click "Restart Daemon" button if needed.
9. As a reader, I want to open any EPUB or PDF **Book** directly from the Library browser or Book Inspector in a native built-in reader view inside Folio.
10. As a reader, I want my **Reading Progress** (chapter/scroll position for EPUB, page number for PDF, and overall percentage) persisted in SQLite and restored automatically when I reopen a Book.
11. As a reader, I want opening an `unread` Book in the reader to automatically transition its **Reading Status** to `reading`, and reaching the end (>= 98%) to offer marking it `finished`.
12. As a reader reading an EPUB, I want a chapter Table of Contents drawer, font-size controls, and reading themes (`system`, `light`, `sepia`, `dark`), so that long reading sessions are comfortable.
13. As a reader reading a PDF, I want native Apple `PDFKit` rendering with smooth scrolling, zoom controls, page indicator, and page-jump navigation.
14. As an AI assistant user, I want `Book` details (including via MCP) to reflect **Reading Progress** (`percent`, `updatedAt`) so my assistant knows where I am in a Book.

## Implementation Decisions

- **Calibre Importer (`@folio/schema` + `@folio/daemon` + `apps/desktop`)**:
  - Add `CalibreImportPreview`, `CalibreImportRequest`, and `CalibreImportResult` schemas to `@folio/schema`.
  - Build a `CalibreImporter` Effect service in `@folio/daemon` opening `<calibreDir>/metadata.db` with `new Database(path, { readonly: true })` (strictly read-only!), querying Calibre's standard schema (`books`, `authors`, `books_authors_link`, `data`, `tags`, `books_tags_link`, `series`, `books_series_link`, `publishers`, `books_publishers_link`, `ratings`, `books_ratings_link`, `comments`, `identifiers`), computing SHA-256 for deduplication against `LibraryRepo`, and copying book files + `cover.jpg` into `FileStorage`.
  - Expose `POST /api/import/calibre/preview` and `POST /api/import/calibre` in `http-router.ts` and a guided Calibre Import modal/panel in `apps/desktop` (with native folder picker via `DesktopDialog`).
- **Reading Progress & EPUB/PDF Serving (`@folio/schema` + `@folio/daemon`)**:
  - Add `ReadingProgress` and `UpdateReadingProgressInput` schemas in `@folio/schema` and an idempotent `reading_progress` table in `LibraryRepo` (`book_id`, `format`, `locator`, `percent`, `updated_at`), hydrated onto `Book` (optional `readingProgress: ReadingProgress | null`).
  - Expose `GET /api/books/:id/progress`, `PUT /api/books/:id/progress`, `GET /api/books/:id/formats/:format/file` (streaming the managed PDF/EPUB file with proper `Content-Type` and path confinement inside `booksDir`), and `GET /api/books/:id/epub/manifest` + `GET /api/books/:id/epub/resource/*` (serving parsed spine/TOC and individual EPUB zip entries safely for `WKWebView` with zero temp-file sprawl).
- **Native macOS Reader Module (`apps/desktop/Modules/FolioReader`)**:
  - Scaffold an app-local NitroUI native module (`FolioReader`) with Swift views wrapping Apple `PDFKit` (`PDFView`) and sandboxed `WKWebView` (configured with content-security rules blocking external network loads and inline untrusted scripts while injecting Folio's theme/typography/progress bridge).
  - Integrate a full-window Reader view in `apps/desktop` launched from `BookInspector` ("Read EPUB" / "Read PDF") or double-click/card action, with debounced `PUT /api/books/:id/progress` persistence, EPUB TOC/theme/font toolbar, and PDF zoom/page controls.
- **Swift Daemon Supervision (`apps/desktop/macos/Sources/desktop/` + `Modules/FolioDaemon`)**:
  - Add a `DaemonSupervisor` Swift actor/class owned by `AppDelegate`: probes `GET /health` first; if unreachable, spawns `@folio/daemon` (`bun` + resolved daemon entrypoint), captures output to `~/Library/Logs/Folio/daemon.log`, restarts on unexpected exit with capped backoff (max 3 retries), and sends `SIGTERM` on `applicationWillTerminate` only if it owns the child process.
  - Expose lightweight native status/restart methods (`getDaemonState`, `restartDaemon`, `getLogPath`) to JS via a small `FolioDaemon` Nitro module so `ConnectionBanner` shows live supervision state and a one-click Restart action.

## Testing Decisions

- **Calibre Importer**: Build real in-test Calibre `metadata.db` SQLite fixtures + temp Calibre folder trees (books, formats, `cover.jpg`, ratings 0–10, series, tags, HTML comments, ISBN identifiers) and test `preview` + `import` + re-import deduplication + read-only guarantee through the HTTP router seam.
- **Reading Progress & Reader Endpoints**: Test `GET/PUT /api/books/:id/progress`, `unread -> reading` auto-transition, `GET /api/books/:id/formats/:format/file` (including `booksDir` confinement), and `GET /api/books/:id/epub/manifest` + `/epub/resource/*` (including path-traversal rejection) against real `:memory:` SQLite and real minimal EPUB/PDF fixtures.
- **Desktop & Native Swift Modules**: Unit test `FolioClient` additions and pure reader/import/supervisor state helpers in `apps/desktop/test/`, verify `bun run typecheck`, `bun test`, `bun run macos:prepare`, and `bun run desktop:build` (arm64 Swift compilation of `FolioReader`, `FolioDaemon`, and `AppDelegate`), plus live QA smoke tests.

## Out of Scope

- KOReader bidirectional progress & highlights sync (deferred to V3)
- Creating Folio Highlights directly from text selections inside the built-in reader (deferred to V3)
- Multi-device Kindle profile management (deferred to V3)
- Signed/notarized macOS DMG packaging & GitHub Release pipeline (deferred to V3)

## Further Notes

- All V2 tickets live under `.scratch/folio-v2/issues/` as vertical tracer-bullet slices with explicit `Blocked by` edges.
- Each ticket follows the Orca workflow: top-level worktree -> `antigravity` worker -> code review loop -> blast-radius automated QA -> GitHub Actions CI -> squash-merge into `main`.
