# 10: Book inspector, metadata editor, Collections/Tags UI & enrichment picker

**What to build:** Add the Book detail/inspector view in the NitroUI macOS app so readers can inspect a Book, edit metadata inline, manage Tags and Collections, delete a Book, and run online Metadata Candidate search and apply chosen metadata and Covers.

**Blocked by:** 05: Online metadata & Cover enrichment (Open Library + Google Books), 09: NitroUI macOS shell, typed FolioClient, sidebar facets & Library browser

**Status:** ready-for-agent

- [ ] Selecting a Book opens the inspector showing Cover, metadata, Formats, Reading Status, Tags, Collections, and Kindle sync badge
- [ ] Readers can edit title, authors, series, series index, rating, Reading Status, description, Tags, and Collection memberships and persist changes via `FolioClient`
- [ ] Readers can create/rename/delete Collections from the UI and delete a Book with confirmation
- [ ] Online enrichment picker queries Open Library + Google Books, previews Metadata Candidates (including Cover), and applies selected fields/Cover to the Book
- [ ] Client/state tests, `bun run typecheck`, and `bun run desktop:build` pass
