# 09: NitroUI macOS shell, typed FolioClient, sidebar facets & Library browser

**What to build:** Replace the template NitroUI screen with the native macOS Folio shell: a typed `FolioClient` consuming `@folio/schema`, a daemon connection health/reconnect banner, a Library Facets sidebar, a Book cover grid & list view with instant FTS search and sort controls, and a Book import flow.

**Blocked by:** 03: Managed ebook ingestion (EPUB extraction, file storage & Covers), 04: Collections & Tags management end-to-end

**Status:** ready-for-agent

- [ ] `FolioClient` in `apps/desktop` decodes all daemon responses through `@folio/schema` and surfaces typed connection and API errors
- [ ] App checks `/health` on launch and displays a clear disconnected/reconnect banner when `@folio/daemon` is not running
- [ ] Native macOS NitroUI layout renders the Library Facets sidebar (All Books, Reading Statuses, Synced to Kindle, Highlights, Collections, Authors, Series, Tags) and updates active filters on selection
- [ ] Main view supports cover grid and list modes, instant FTS5 search, sort controls, and importing a Book into the Library
- [ ] `FolioClient` and view-model state tests pass, `bun run typecheck` passes across all workspaces, and `bun run desktop:build` compiles cleanly
