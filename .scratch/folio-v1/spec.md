# Folio V1 Spec

**Status:** ready-for-agent

## Problem Statement

Readers on macOS who own DRM-free ebooks and a Kindle have to choose between Calibre (powerful, but a dated Qt UI with no native macOS feel and no AI/MCP integration) and Apple Books (native, but closed, weak on metadata curation, and incompatible with Kindle sideloading). Managing a local Library, keeping metadata and Covers clean, syncing Books to a Kindle over USB or SSH without manual conversion steps, and importing Kindle Clippings into a searchable local store all require stitching together separate tools.

## Solution

Folio is an open-source, local-first native macOS book Library manager built on a Bun + SQLite FTS5 + Effect daemon (`@folio/daemon`), a shared Effect Schema contract package (`@folio/schema`), an MCP server for AI assistants, and a NitroUI macOS desktop app (`apps/desktop`). Users drop in ebooks, search and organize their Library with Tags and Collections, enrich metadata and Covers from Open Library and Google Books, sync Books to a Kindle over USB or SSH (with automatic cached EPUB-to-AZW3 conversion when Calibre is installed), and import/search their Kindle Highlights.

## User Stories

1. As a contributor, I want a single Bun workspace with strict TypeScript and shared Effect Schemas, so that domain types stay aligned across the database, HTTP daemon, MCP server, and macOS desktop app without unsafe casts.
2. As an open-source user, I want Folio to ship with no hardcoded personal device names, IP addresses, or credentials, so that I can configure my own Library path and Device Profile safely.
3. As a reader, I want to import EPUB and other ebook files into my managed Library with automatic metadata and Cover extraction, so that my Books are safely stored and deduplicated by SHA-256 without requiring Calibre to be installed.
4. As a reader, I want to search my Library with instant full-text search across title, authors, series, description, Tags, and ISBN, so that I can find any Book immediately.
5. As a reader, I want to filter my Library by Reading Status (`unread`, `reading`, `finished`), Collection, author, series, Tag, or Kindle sync status, and sort by title, author, date, rating, or series order, so that I can browse large Libraries effortlessly.
6. As a reader, I want to view and edit a Book's metadata (title, authors, series, series index, description, publisher, published date, language, ISBN, rating, Reading Status, Tags, Collections, and Cover), so that my Library stays accurate.
7. As a reader, I want to delete a Book from my Library and have its managed Book Format files, Cover image, and FTS index entries cleaned up, so that no orphaned files remain on disk.
8. As a reader, I want to create, rename, delete, and reorder Collections with SF Symbol icons, and add or remove Books from Collections, so that I can curate reading lists.
9. As a reader, I want to search Open Library and Google Books for Metadata Candidates by title, author, or ISBN, preview the results, and apply chosen fields and download the Cover to a Book, so that poorly tagged ebooks are easy to clean up.
10. As a reader, I want to run Folio's local HTTP daemon and inspect its health and Library endpoints over `127.0.0.1:4747`, so that the desktop app and local scripts share one consistent source of truth.
11. As an AI assistant user, I want Folio to expose a stdio MCP server backed by the same Library services, so that my AI tools can search my Library, inspect Books, organize Collections/Tags, search Highlights, and trigger metadata lookups or Kindle sync.
12. As a Kindle owner, I want to configure my Device Profile (name, Transport preference `auto`/`usb`/`ssh`, USB mount path, SSH host/port/user/key) in Folio settings, so that my Kindle connection persists without editing environment variables.
13. As a Kindle owner, I want to check whether my Kindle is reachable over USB or SSH and see which Books are currently synced, so that I know the device state before transferring.
14. As a Kindle owner, I want to send a Book to my Kindle over USB or SSH and have Folio automatically convert EPUB to AZW3 via `ebook-convert` (caching the AZW3 Book Format in my Library) when sending to a stock Kindle, or show a clear actionable error if Calibre is missing and no Kindle-native format exists.
15. As a Kindle owner, I want to remove a synced Book from my Kindle and clear its Device Sync record, so that I can manage space on my device.
16. As a Kindle owner, I want to import `My Clippings.txt` (directly from my connected Kindle or from a local file), deduplicate Clippings by fingerprint, automatically link them to matching Books in my Library, and browse/search/delete Highlights.
17. As a macOS user, I want a native NitroUI macOS app with a sidebar showing Library Facets (All Books, Reading Statuses, Synced to Kindle, Highlights, Collections, Authors, Series, Tags), so that navigation feels like a first-class macOS app.
18. As a macOS user, I want to browse Books in a cover grid or list view with instant search and sort controls, so that I can visually scan my Library.
19. As a macOS user, I want a Book inspector/detail view where I can edit metadata, manage Tags and Collections, run online metadata enrichment with candidate picking, trigger Kindle sync, and view that Book's Highlights.
20. As a macOS user, I want a dedicated Highlights view to search and browse all imported Kindle Highlights across my Library.
21. As a macOS user, I want a Kindle Sync & Settings view where I can configure my Device Profile, test connection status, import Clippings, and see sync state.
22. As a macOS user, I want the desktop app to show a clear disconnected/reconnect banner if `@folio/daemon` is not running, so that I immediately know how to start or reconnect to it.

## Implementation Decisions

- **Monorepo & Strict TypeScript**: Convert the root repository to Bun workspaces (`packages/schema`, `packages/daemon`, `apps/desktop`) with a single root lockfile and a shared `tsconfig.base.json` enabling `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and `noImplicitOverride`.
- **Single-source-of-truth schemas (ADR-0001)**: Create `@folio/schema` using `effect` (`Schema`) to define all domain entities (`Book`, `BookFormat`, `Collection`, `Highlight`, `LibraryFacets`, `MetadataCandidate`, `DeviceProfile`, `DeviceSync`, `SyncStatus`) and all HTTP API & MCP request/response schemas. Remove `zod`.
- **Daemon Effect architecture (ADR-0001)**: Refactor `@folio/daemon` around deep modules with explicit Effect seams (`Context.Tag` / `Layer`) and tagged errors:
  - `LibraryRepo` (SQLite + FTS5 via `bun:sqlite`, decoding rows with `@folio/schema` instead of `as` casts)
  - `FileStorage` (managed Library directory for Book Formats, Covers, and SHA-256 hashing)
  - `EpubExtractor` (zero-Calibre EPUB metadata & Cover extraction via `fflate`)
  - `CalibreConverter` (optional `ebook-convert` wrapper for EPUB -> AZW3 conversion with actionable error when unavailable)
  - `MetadataFetcher` (Open Library + Google Books lookup and Cover download)
  - `KindleTransport` (USB mount and SSH/SFTP adapters with `auto` selection, remote file upload/delete, and `My Clippings.txt` fetch)
  - `LibraryService` (deep orchestration module combining the above behind a clean interface shared by both HTTP and MCP)
- **Managed Library & Calibre policy (ADR-0002)**: Importing copies ebook files into `<booksDir>/<bookId>/<slug>.<ext>`, records SHA-256 to avoid duplicate imports, and extracts Covers into `<coversDir>/`. Sending an EPUB to a stock Kindle converts to AZW3 via `CalibreConverter` if installed and caches the AZW3 as a new `BookFormat`; if Calibre is absent and no Kindle-native format (`.azw3`, `.mobi`, `.kfx`, `.pdf`) exists, sync returns a typed actionable error.
- **Device Profile persistence**: Store Device Profile settings in SQLite (`settings` / `device_profiles` table) with optional environment-variable overrides and zero hardcoded personal defaults.
- **HTTP Daemon & MCP Server (ADR-0003)**: Expose a typed REST JSON API on `127.0.0.1:4747` (validated at request/response boundaries with `@folio/schema`, including cover image serving and health endpoint) and a stdio MCP server (`@modelcontextprotocol/sdk`) calling the same `LibraryService`.
- **NitroUI macOS Desktop App**: Build a thin typed `FolioClient` consuming `@folio/schema` types, paired with a native macOS NitroUI layout (sidebar with Library Facets, main Library grid/list + search/sort toolbar, Book inspector + metadata editor + online enrichment modal, Highlights view, Kindle Sync & Device Profile settings view, and daemon connection banner). Follow NitroUI macOS conventions from `apps/desktop/AGENTS.md`.

## Testing Decisions

- **Behavior-focused TDD**: Test observable external behavior through module interfaces rather than internal SQL strings or private helper details.
- **Highest-level daemon seams**:
  - Exercise `LibraryService`, the HTTP router, and the MCP server directly against a real `:memory:` SQLite database and a temp-directory `FileStorage`.
  - Swap only external I/O boundaries (`MetadataFetcher`, `CalibreConverter`, `KindleTransport`) via in-memory Effect `Layer` fakes so tests are fast, deterministic, and offline-safe.
  - Keep focused pure tests for parsers with tricky edge cases (`EpubExtractor` on real minimal ZIP/OPF fixtures, `parseMyClippings` on multi-format Kindle clippings fixtures).
- **Desktop seams**:
  - Test `FolioClient` against a fake/stub fetch handler (verifying `@folio/schema` decoding and error handling) and test pure view-model/filter state logic.
  - Verify `bun run typecheck` across all workspaces and `bun run desktop:build` (macOS Swift/NitroUI build) on UI tickets.

## Out of Scope

- Built-in EPUB/PDF reader inside the macOS app
- One-click Calibre `metadata.db` bulk library importer
- KOReader-specific sync workflows and reading progress sync
- Multi-device sync management (V1 supports one active Device Profile)
- Swift AppDelegate auto-spawning / LaunchAgent daemon supervision
- Signed/notarized macOS DMG packaging and auto-updater
- iOS / iPadOS / Android apps

## Further Notes

- All tickets for this spec live under `.scratch/folio-v1/issues/` as independent vertical tracer-bullet slices with explicit `Blocked by` edges so AFK agents can work the unblocked frontier in parallel.
- When implementing tickets in Orca, follow the user's Orca workflow: one top-level worktree per PR targeting `main`, verified by a review agent before merging.
