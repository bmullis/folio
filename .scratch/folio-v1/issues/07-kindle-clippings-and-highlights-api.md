# 07: Kindle My Clippings.txt import, Book matching & Highlights API

**What to build:** Import Kindle Clippings (either pulled directly from a connected Kindle via `KindleTransport` or uploaded as raw text), deduplicate by fingerprint, automatically link Highlights to matching Books in the Library, and expose browse/search/delete Highlights endpoints.

**Blocked by:** 06: Device Profile settings & Kindle USB/SSH Transport with Calibre conversion

**Status:** ready-for-agent

- [ ] Clippings parser handles highlights, notes, bookmarks, UTF-8 BOM, CRLF/LF line endings, and varied date/location formats with deterministic fingerprint deduplication
- [ ] Imported Clippings automatically match and link to existing Books in the Library by normalized title/author while preserving unlinked Highlights when no Book matches
- [ ] HTTP daemon exposes `POST /api/highlights/import` (from connected device or submitted raw text), `GET /api/highlights` (filter by `bookId`, search query, limit), and `DELETE /api/highlights/:id`
- [ ] `GET /api/facets` reflects the up-to-date `highlightsCount`
- [ ] Behavior tests verify parser edge cases, re-import deduplication, Book linking, and HTTP endpoints using fake `KindleTransport`
