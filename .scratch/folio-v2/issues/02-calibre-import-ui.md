# 02: Calibre Import UI (folder picker, dry-run preview & import summary)

**What to build:** Add a native macOS Calibre Import flow in `apps/desktop` so readers can pick their Calibre library folder, inspect a **Calibre Import Preview**, run the import, and see the results reflected immediately in their Library and sidebar facets.

**Blocked by:** 01: Calibre metadata.db read-only scanner, preview & bulk importer API

**Status:** ready-for-agent

- [ ] `FolioClient` exposes `previewCalibreImport(calibreDir)` and `importCalibreLibrary(calibreDir)` decoded through `@folio/schema`
- [ ] Pure Calibre import state module manages folder selection, preview loading, import execution, result summary, and error handling
- [ ] Native macOS Calibre Import panel/bar (accessible from toolbar or Import Book flow) supports picking a folder via `DesktopDialog` or typing a path, viewing preview counts (books, formats, duplicates), running import, and displaying `{ imported, skippedDuplicates, failed }`
- [ ] Successful import refreshes Books and Library Facets cleanly
- [ ] Unit tests, `bun run typecheck`, and `bun run desktop:build` pass
