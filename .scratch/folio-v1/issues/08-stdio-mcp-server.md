# 08: Stdio MCP server over LibraryService

**What to build:** Expose a stdio MCP server backed by the same Effect `LibraryService` and `@folio/schema` contracts so AI assistants can search the Library, inspect and edit Books, manage Collections and Tags, search Metadata Candidates, search Highlights, and trigger Kindle sync.

**Blocked by:** 04: Collections & Tags management end-to-end, 05: Online metadata & Cover enrichment (Open Library + Google Books), 07: Kindle My Clippings.txt import, Book matching & Highlights API

**Status:** ready-for-agent

- [ ] `bun run mcp` starts a stdio MCP server using `@modelcontextprotocol/sdk` backed by `LibraryService`
- [ ] MCP tools cover: listing/searching Books, getting Book details & Library Facets, updating Book metadata/Tags/Reading Status, managing Collections, searching Metadata Candidates, searching Highlights, and checking Kindle status / syncing a Book
- [ ] All MCP tool arguments and structured outputs validate through `@folio/schema` with clean error reporting
- [ ] Behavior tests exercise MCP tool invocation end-to-end through an in-memory MCP transport against `:memory:` SQLite and fake external Layers
