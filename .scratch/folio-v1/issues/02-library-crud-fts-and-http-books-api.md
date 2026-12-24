# 02: Library CRUD, FTS5 search, and HTTP daemon health + Books API

**What to build:** Build the `LibraryRepo` (SQLite + FTS5 using Effect and `@folio/schema` row decoding with no unsafe type assertions), the `LibraryService` deep module for Book CRUD, filtering, sorting, FTS5 search, and Library Facets, and the Bun HTTP daemon (`127.0.0.1:4747`) exposing health, facets, and Book endpoints.

**Blocked by:** 01: Workspace, strict TypeScript, @folio/schema, and Effect foundation

**Status:** ready-for-agent

- [ ] `LibraryRepo` runs migrations idempotently and decodes all SQLite rows through `@folio/schema` without `as` casts or `!` assertions
- [ ] HTTP daemon serves `GET /health`, `GET /api/facets`, `GET /api/books` (search, status/tag/author/series/collection/synced filters, sort, pagination), `GET /api/books/:id`, `POST /api/books`, `PATCH /api/books/:id`, and `DELETE /api/books/:id`
- [ ] Request bodies and query params are validated via `@folio/schema` and return structured typed error responses on invalid input or missing Books
- [ ] FTS5 search matches across title, authors, series, description, Tags, and ISBN and stays in sync on create, update, and delete
- [ ] Behavior tests exercise the HTTP router end-to-end against real `:memory:` SQLite
