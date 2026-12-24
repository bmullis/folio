# 01: Calibre metadata.db read-only scanner, preview & bulk importer API

**What to build:** Enable read-only scanning of an existing Calibre library directory (`metadata.db`) to produce a **Calibre Import Preview** and perform a managed copy import into Folio's **Library** with SHA-256 deduplication and full metadata/cover/series/rating/tag preservation.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `@folio/schema` defines `CalibreImportRequest`, `CalibreImportPreview`, and `CalibreImportResult` Effect Schemas
- [ ] `CalibreImporter` Effect service opens `<calibreDir>/metadata.db` strictly read-only, never mutates the source directory, and reads authors, series + series_index, ratings (0–10 converted to 0–5 stars), publisher, published date, ISBN, HTML-stripped description, tags, formats, and `cover.jpg`
- [ ] `POST /api/import/calibre/preview` returns total books, total formats, tag/series counts, and SHA-256 duplicate counts without modifying Folio's Library
- [ ] `POST /api/import/calibre` copies Book Formats and Covers into managed `FileStorage`, skips duplicate Book Formats by SHA-256, updates SQLite + FTS5 + Facets, and returns `{ imported, skippedDuplicates, failed, errors }`
- [ ] Behavior tests build real SQLite Calibre `metadata.db` fixtures + temp directory trees and verify preview, import, re-import deduplication, read-only guarantee, and error handling through the HTTP router seam
