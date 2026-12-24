# 04: MCP Resources, MCP Prompts & Host Setup Docs

**What to build:** Upgrade Folio's MCP server capabilities to expose `folio://` Resources & Resource Templates and 4 reusable workflow Prompts, document copy-paste MCP host setup in `README.md`, and verify everything end-to-end over live `StdioClientTransport`.

**Blocked by:** 02: Agentic Book reading tools (TOC & paginated chapter text), 03: Bulk & Library hygiene tools (audit & batch update)

**Status:** ready-for-agent

- [ ] `mcp-server.ts` declares `capabilities: { tools: {}, resources: {}, prompts: {} }` and implements `resources/list`, `resources/templates/list`, and `resources/read` for `folio://library/facets`, `folio://library/audit`, `folio://device/status`, `folio://device/profile`, `folio://books/{bookId}`, `folio://books/{bookId}/highlights`, and `folio://books/{bookId}/toc`
- [ ] `mcp-server.ts` implements `prompts/list` and `prompts/get` for `triage_library`, `kindle_sync_session`, `summarize_highlights`, and `reading_recap`
- [ ] `README.md` documents copy-paste MCP host setup snippets (Claude Desktop, Cursor, Codex, Antigravity) and summarizes available tools, resources, and prompts with zero personal paths
- [ ] `InMemoryTransport` and live `StdioClientTransport` tests verify tools, resources, resource templates, prompts, and clean stdin-EOF shutdown with zero stdout pollution
