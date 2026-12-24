# Folio

Folio is an open-source, local-first native macOS book library manager built with NitroUI Desktop, Bun, SQLite FTS5, Effect, MCP, and wireless/USB Kindle sync.

## Features

- **Managed local Library**: Copies DRM-free ebooks into `~/Folio Library` with SHA-256 deduplication, zero-Calibre EPUB metadata/cover extraction, and SQLite FTS5 full-text search.
- **Organization & curation**: Reading statuses (`unread`, `reading`, `finished`), case-insensitive Tags, SF Symbol Collections with manual ordering, and live sidebar Library Facets.
- **Online metadata enrichment**: Search Open Library and Google Books for Metadata Candidates and apply chosen fields and Covers.
- **USB & SSH Kindle sync**: Configure a Device Profile for USB or SSH/SFTP transfer, with optional cached EPUB-to-AZW3 conversion when Calibre's `ebook-convert` is installed.
- **Kindle Clippings & Highlights**: Import `My Clippings.txt` directly from a connected Kindle or local file with fingerprint deduplication and automatic Book linking.
- **Local HTTP daemon & MCP server**: Typed local REST API on `127.0.0.1:4747` and a stdio MCP server sharing the same Effect-backed Library services.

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

## Prerequisites

- **macOS** (for the NitroUI desktop app; `@folio/schema` and `@folio/daemon` run on any platform supported by Bun)
- **[Bun](https://bun.sh/)** (`>= 1.2`)
- **Xcode / Swift toolchain** (only required to build/run `apps/desktop`)
- **Calibre (`ebook-convert`)** *(optional)* — only required if converting EPUBs to AZW3 for stock Kindle sideloading

## Local Setup

```bash
# Install all workspace dependencies
bun install

# Typecheck all packages (@folio/schema, @folio/daemon, apps/desktop)
bun run typecheck

# Run tests
bun test
```

## Running Locally

```bash
# Start the local HTTP daemon (127.0.0.1:4747)
bun run daemon

# Start the stdio MCP server
bun run mcp

# Start the NitroUI macOS desktop app
bun run desktop:run
```

## MCP Server (AI Agent Integration)

Folio includes a stdio [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server (`bun run mcp`) backed by the same Effect `LibraryService` as the desktop app. It exposes **26 tools**, **7 `folio://` resources & templates**, and **4 workflow prompts** so AI assistants can ingest ebooks, audit and organize your Library, pull Kindle Clippings, sync your Kindle, and read EPUB chapters for spoiler-free recaps.

Replace `/path/to/folio` below with the path to your local Folio checkout. `FOLIO_DATA_DIR` is optional and defaults to `~/Folio Library`.

### Host Setup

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

### MCP Tools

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

### MCP Resources & Resource Templates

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

### MCP Prompts

| Prompt | Arguments | Description |
| --- | --- | --- |
| `triage_library` | *(none)* | Audit the Library, enrich missing metadata and Covers, organize Tags and Collections, and summarize changes |
| `kindle_sync_session` | *(none)* | Check Kindle status and Device Profile, import latest Clippings, and sync/unsync Books as appropriate |
| `summarize_highlights` | `bookId` *(optional)*, `tag` *(optional)* | Load Highlights (optionally scoped by Book ID or Tag) and synthesize themes, quotes, and citations |
| `reading_recap` | `bookId` *(required)* | Inspect Reading Progress, TOC, Highlights, and chapter text up to your current position for a spoiler-free recap |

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

## License

[MIT](LICENSE)
