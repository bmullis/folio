# Folio

**An open-source, local-first native macOS book library manager — built with NitroUI Desktop, Bun, SQLite FTS5, Effect, MCP, and wireless/USB Kindle sync.**

[![CI](https://github.com/bmullis/folio/actions/workflows/ci.yml/badge.svg)](https://github.com/bmullis/folio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: macOS 13+](https://img.shields.io/badge/Platform-macOS%2013%2B-black.svg)](#prerequisites)
[![Runtime: Bun >= 1.2](https://img.shields.io/badge/Bun-%3E%3D1.2-fbf0df.svg)](https://bun.sh/)
[![Protocol: MCP](https://img.shields.io/badge/Protocol-MCP-6e40c9.svg)](#mcp-server-ai-agent-integration)

---

## Features

- **Managed local Library**: Copies DRM-free ebooks into `~/Folio Library` with SHA-256 deduplication, zero-Calibre EPUB metadata and cover extraction, and SQLite FTS5 full-text search.
- **Native macOS EPUB & PDF Reader**: Built-in `PDFKit` PDF viewer and sandboxed `WKWebView` EPUB reader with persisted Reading Progress, Table of Contents navigation, themes and typography controls, and one-click Mark as Finished.
- **Read-only Calibre Library Import**: Preview and import Books, Book Formats, Covers, Tags, series, and ratings from an existing Calibre `metadata.db` without modifying your Calibre library.
- **Organization & Curation**: Reading Statuses (`unread`, `reading`, `finished`), case-insensitive Tags, SF Symbol Collections with manual ordering, and live sidebar Library Facets.
- **Online Metadata & Cover Enrichment**: Search Open Library and Google Books for Metadata Candidates and apply chosen bibliographic fields and Covers.
- **USB & Wireless SSH Kindle Sync**: Configure a Device Profile for USB or SSH/SFTP transfer, with optional cached Calibre `ebook-convert` EPUB-to-AZW3 conversion when needed for stock Kindle sideloading.
- **Kindle Clippings & Highlights**: Import `My Clippings.txt` directly from a connected Kindle or local file with fingerprint deduplication and automatic Book linking.
- **Automatic Daemon Supervision & Local API**: The macOS app automatically launches and supervises the local `127.0.0.1:4747` HTTP daemon with health checks and crash recovery.
- **First-Class MCP Server**: Stdio MCP server (`bun run mcp`) exposing **26 tools**, **7 `folio://` resources & templates**, and **4 workflow prompts** backed by the same Effect services as the desktop app.

## Quick Start

### Prerequisites

- **macOS 13+** (for the NitroUI desktop app; `@folio/schema` and `@folio/daemon` run on any platform supported by Bun)
- **[Bun](https://bun.sh/)** (`>= 1.2`)
- **Xcode / Swift toolchain** (only required to build or run `apps/desktop`)
- **Calibre (`ebook-convert`)** *(optional)* — only required if converting EPUBs to AZW3 for stock Kindle sideloading

### Install & Verify

```bash
# Install all workspace dependencies
bun install

# Typecheck all packages (@folio/schema, @folio/daemon, apps/desktop)
bun run typecheck

# Run tests
bun test
```

### Running Locally

Both desktop commands **automatically launch and supervise the local HTTP daemon** (`127.0.0.1:4747`) — no second terminal is required:

```bash
# Launch the macOS desktop app in dev mode with HMR (auto-starts daemon)
bun run desktop:start

# Build and run the macOS desktop app (auto-starts daemon)
bun run desktop:run
```

For standalone or headless usage:

```bash
# Run the local HTTP daemon standalone (127.0.0.1:4747)
bun run daemon

# Run the stdio MCP server
bun run mcp
```

## MCP Server (AI Agent Integration)

Folio includes a stdio [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server (`bun run mcp`) backed by the same Effect `LibraryService` as the desktop app.

### What you can ask your AI assistant

- **Import a folder of ebooks**: *"Scan `~/Downloads/ebooks` for new EPUBs and PDFs, show me a dry-run preview first, then import them."*
- **Audit and enrich your Library**: *"Run a library audit, find Books missing Covers or descriptions, and fetch candidate metadata from Open Library."*
- **Get a spoiler-free chapter recap**: *"I'm picking back up on my current book — give me a spoiler-free recap up to my saved reading progress using my highlights."*
- **Run a Kindle sync session**: *"Check if my Kindle is connected, import any new highlights from `My Clippings.txt`, and sync my `reading` books."*
- **Curate Collections & Tags**: *"Find all my sci-fi books tagged `unread` and organize them into a new `Summer Sci-Fi` Collection."*

### Host Setup

Replace `/path/to/folio` below with the path to your local Folio checkout. `FOLIO_DATA_DIR` is optional and defaults to `~/Folio Library`.

#### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "folio": {
      "command": "bun",
      "args": ["run", "--cwd", "/path/to/folio", "mcp"],
      "env": {
        "FOLIO_DATA_DIR": "~/Folio Library"
      }
    }
  }
}
```

#### Cursor

Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "folio": {
      "command": "bun",
      "args": ["run", "--cwd", "/path/to/folio", "mcp"],
      "env": {
        "FOLIO_DATA_DIR": "~/Folio Library"
      }
    }
  }
}
```

#### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.folio]
command = "bun"
args = ["run", "--cwd", "/path/to/folio", "mcp"]

[mcp_servers.folio.env]
FOLIO_DATA_DIR = "~/Folio Library"
```

Or register via the Codex CLI:

```bash
codex mcp add folio --env FOLIO_DATA_DIR="~/Folio Library" -- bun run --cwd /path/to/folio mcp
```

#### Antigravity

Add to your Antigravity `mcp_config.json`:

```json
{
  "mcpServers": {
    "folio": {
      "command": "bun",
      "args": ["run", "--cwd", "/path/to/folio", "mcp"],
      "env": {
        "FOLIO_DATA_DIR": "~/Folio Library"
      }
    }
  }
}
```

### MCP Reference

<details>
<summary><strong>MCP Tools (26 tools)</strong></summary>

#### Library & Books

| Tool | Description |
| --- | --- |
| `folio_get_facets` | Get Library Facets (totals by Reading Status, synced count, Highlight count, Collections, authors, series, Tags) |
| `folio_audit_library` | One-shot audit of Books missing Covers, descriptions, ISBNs, or Tags, unsynced `reading` Books, and unlinked Highlights |
| `folio_list_books` | List, FTS5-search, filter (status, tag, collection, author, series, synced), and sort Books |
| `folio_get_book` | Get full details for a single Book including Book Formats, Reading Progress, and Device Sync records |
| `folio_create_book` | Create a new Book record directly with bibliographic metadata, Tags, and Collections |
| `folio_update_book` | Update a Book's metadata, Reading Status, rating, Tags (`tags`/`addTags`/`removeTags`), or Collections |
| `folio_batch_update_books` | Apply updates to up to 100 Books in a single call with per-Book partial-result reporting |
| `folio_delete_book` | Permanently delete a Book along with its managed Book Format files and Cover |

#### Ingestion & Calibre

| Tool | Description |
| --- | --- |
| `folio_import_book` | Import a single local ebook (`.epub`, `.pdf`, `.azw3`, `.mobi`, `.kfx`) with SHA-256 deduplication |
| `folio_import_folder` | Scan a local directory for ebooks (supports `recursive` and `dryRun` preview) and import with deduplication |
| `folio_preview_calibre_import` | Run a read-only Calibre Import Preview against an existing Calibre `metadata.db` |
| `folio_import_calibre` | Import Books, Book Formats, Covers, Tags, series, and ratings from a Calibre library |

#### Collections & Metadata

| Tool | Description |
| --- | --- |
| `folio_list_collections` | List all Collections with SF Symbol icons, Book counts, and ordered Book IDs |
| `folio_manage_collection` | Create, rename, or delete a Collection, or add, remove, and reorder Books in a Collection |
| `folio_search_metadata` | Search Open Library and Google Books for Metadata Candidates by title, author, or ISBN |
| `folio_apply_metadata` | Apply chosen metadata fields to a Book and optionally download and store its Cover |

#### Reading & Highlights

| Tool | Description |
| --- | --- |
| `folio_get_book_toc` | Inspect an EPUB Book's Table of Contents and ordered chapter spine |
| `folio_read_book_chapter` | Read bounded, XHTML-stripped plain text for an EPUB chapter with `offset`/`maxChars` pagination |
| `folio_update_reading_progress` | Persist Reading Progress (format, locator, percent) and transition `unread` Books to `reading` |
| `folio_list_highlights` | List or search imported Kindle Highlights, optionally filtered by `bookId` or `search` |
| `folio_import_clippings` | Import Kindle `My Clippings.txt` from a connected Kindle (`device`) or raw text (`text`) |
| `folio_delete_highlight` | Permanently delete a Highlight by ID |

#### Kindle Sync & Device Profile

| Tool | Description |
| --- | --- |
| `folio_device_status` | Check Kindle reachability, active Transport (`usb`/`ssh`), Calibre availability, and synced Book count |
| `folio_get_device_profile` | Read the configured Kindle Device Profile (Transport preference, reader mode, USB mount, SSH settings) |
| `folio_update_device_profile` | Update Kindle Device Profile settings |
| `folio_sync_book` | Sync a Book to the Kindle (converting EPUB to cached AZW3 when needed) or unsync a synced Book |

</details>

<details>
<summary><strong>MCP Resources &amp; Resource Templates (7 resources)</strong></summary>

All resources return `application/json`.

| URI / Template | Type | Description |
| --- | --- | --- |
| `folio://library/facets` | Static | Aggregated Library Facets counts |
| `folio://library/audit` | Static | One-shot Library hygiene audit report |
| `folio://device/status` | Static | Current Kindle connection status and active Transport |
| `folio://device/profile` | Static | Configured Kindle Device Profile settings |
| `folio://books/{bookId}` | Template | Full record for a single Book |
| `folio://books/{bookId}/highlights` | Template | Kindle Highlights linked to a specific Book |
| `folio://books/{bookId}/toc` | Template | EPUB Table of Contents and reading spine for a specific Book |

</details>

<details>
<summary><strong>MCP Prompts (4 workflow prompts)</strong></summary>

| Prompt | Arguments | Description |
| --- | --- | --- |
| `triage_library` | *(none)* | Audit the Library, enrich missing metadata and Covers, organize Tags and Collections, and summarize changes |
| `kindle_sync_session` | *(none)* | Check Kindle status and Device Profile, import latest Clippings, and sync/unsync Books as appropriate |
| `summarize_highlights` | `bookId` *(optional)*, `tag` *(optional)* | Load Highlights (optionally scoped by Book ID or Tag) and synthesize themes, quotes, and citations |
| `reading_recap` | `bookId` *(required)* | Inspect Reading Progress, TOC, Highlights, and chapter text up to your current position for a spoiler-free recap |

</details>

## Architecture

Folio is a Bun workspace monorepo with three packages:

```text
packages/
  schema/   @folio/schema  — Effect Schema single source of truth for domain models, API payloads, and tagged errors
  daemon/   @folio/daemon  — Bun + SQLite FTS5 + Effect services, HTTP daemon (127.0.0.1:4747), and stdio MCP server
apps/
  desktop/  desktop        — Native macOS NitroUI React app consuming @folio/schema and the daemon HTTP API
```

For domain terminology and architecture decisions, see [GLOSSARY.md](GLOSSARY.md) and [docs/adr/](docs/adr/).

## Configuration

Folio ships with zero hardcoded personal device names, LAN IPs, MAC addresses, or credentials. All settings are configurable via the app's Device Profile settings or environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `FOLIO_DATA_DIR` | `~/Folio Library` | Local directory for SQLite database, Book Formats, and Covers |
| `FOLIO_HOST` | `127.0.0.1` | Daemon HTTP bind host |
| `FOLIO_PORT` | `4747` | Daemon HTTP bind port |
| `KINDLE_TRANSPORT` | `auto` | Preferred transport (`auto`, `usb`, or `ssh`) |
| `KINDLE_READER_MODE` | `stock` | Target reader mode (`stock` or `koreader`) |
| `KINDLE_USB_MOUNT` | `/Volumes/Kindle` | Local USB mount path |
| `KINDLE_NAME` | *(unset)* | Optional display name for your e-reader |
| `KINDLE_HOST` | *(unset)* | Optional SSH host for wireless transfer |
| `KINDLE_SSH_PORT` | `2222` | SSH port |
| `KINDLE_SSH_USER` | `root` | SSH username |
| `KINDLE_SSH_KEY_PATH` | `~/.ssh/id_ed25519` | Path to SSH private key (used only if present) |
| `CALIBRE_BIN_DIR` | *(auto-detected)* | Optional directory containing `ebook-convert` |

## Security & Privacy

- **100% local-first**: Your SQLite database, ebooks, covers, and highlights stay on your machine.
- **Localhost-only daemon**: The HTTP API binds exclusively to `127.0.0.1` by default.
- **Read-only Calibre import**: Importing from Calibre never modifies your existing Calibre library or `metadata.db`.
- **Sandboxed EPUB reader**: Chapter content renders in a sandboxed `WKWebView` with JavaScript disabled (`allowsContentJavaScript = false`) and a strict `script-src 'none'` CSP.
- **Zero telemetry**: No analytics, tracking, or background phone-home requests.

See [SECURITY.md](SECURITY.md) for full details and vulnerability reporting instructions.

## Contributing

Contributions are welcome! Please review:

- [CONTRIBUTING.md](CONTRIBUTING.md) — development setup, strict TypeScript conventions, and testing guidelines
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community standards
- [SECURITY.md](SECURITY.md) — security model and private vulnerability disclosure
- [GLOSSARY.md](GLOSSARY.md) — canonical domain terminology
- [docs/adr/](docs/adr/) — architectural decision records

## License

[MIT](LICENSE)
