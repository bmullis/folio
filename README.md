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
