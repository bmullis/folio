# 05: Online metadata & Cover enrichment (Open Library + Google Books)

**What to build:** Enable searching Open Library and Google Books for Metadata Candidates and applying selected fields and downloaded Covers to any Book in the Library.

**Blocked by:** 03: Managed ebook ingestion (EPUB extraction, file storage & Covers)

**Status:** done

- [x] `MetadataFetcher` Effect service queries Open Library and Google Books with timeouts and typed errors, decoding provider responses with `@folio/schema` and handling partial provider failure gracefully
- [x] `GET /api/metadata/search` accepts `title`, `author`, `isbn`, and `limit` and returns merged `MetadataCandidate` results
- [x] `POST /api/books/:id/apply-metadata` applies chosen metadata fields to the Book and optionally downloads and stores the candidate Cover into managed `FileStorage`
- [x] Behavior tests verify search aggregation, partial provider failure, metadata application, and Cover download via fake `MetadataFetcher` Effect Layers without live network calls
