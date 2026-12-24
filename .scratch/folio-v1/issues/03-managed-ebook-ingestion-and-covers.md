# 03: Managed ebook ingestion (EPUB extraction, file storage & Covers)

**What to build:** Allow readers to import ebook files into the managed Library with automatic zero-Calibre EPUB metadata and Cover extraction, SHA-256 deduplication, Cover image serving over HTTP, and managed file cleanup when a Book is deleted.

**Blocked by:** 02: Library CRUD, FTS5 search, and HTTP daemon health + Books API

**Status:** ready-for-agent

- [ ] `FileStorage` Effect service copies imported Book Formats into the managed Library directory, computes SHA-256 hashes, saves Covers, and deletes Book directories cleanly
- [ ] `EpubExtractor` Effect service extracts bibliographic metadata and Cover bytes from EPUB files without requiring Calibre, falling back cleanly to filename parsing for non-EPUB or malformed files
- [ ] `POST /api/books/import` imports a local file or upload, deduplicates identical SHA-256 Book Formats, creates or updates the Book record, and stores any extracted Cover
- [ ] `GET /api/books/:id/cover` serves the Book's Cover image with proper content-type headers (or 404 if absent)
- [ ] Deleting a Book via `DELETE /api/books/:id` removes its managed Book Format files and Cover from disk
- [ ] Behavior tests cover real minimal EPUB ZIP/OPF fixtures, non-EPUB fallback, duplicate import handling, Cover serving, and deletion cleanup using temp-dir storage
