# Folio

A local-first book library manager for macOS with full-text search, metadata enrichment, MCP integration, and wireless or USB Kindle sync.

## Language

### Library

**Library**:
The user's managed local directory containing the SQLite database, copied **Book Format** files, and **Cover** images.
_Avoid_: Vault, workspace, catalog

**Book**:
A single bibliographic work in the **Library**, holding metadata, **Reading Status**, **Tags**, **Collections**, **Book Formats**, and **Device Sync** records.
_Avoid_: Title, item, entry, volume

**Book Format**:
A concrete ebook file (such as EPUB, AZW3, MOBI, or PDF) stored in the **Library** and associated with a **Book**, identified by format extension and SHA-256 hash.
_Avoid_: Attachment, asset, edition

**Cover**:
An image file stored in the **Library** representing a **Book**'s jacket art, either extracted from a **Book Format** or downloaded from a **Metadata Candidate**.
_Avoid_: Thumbnail, artwork, jacket

**Reading Status**:
The user's reading state for a **Book**: `unread`, `reading`, or `finished`.
_Avoid_: Progress state, read state

**Reading Progress**:
The persisted reading position for a **Book** in the built-in reader, recording the active **Book Format**, format-specific locator (EPUB chapter href + scroll ratio or 1-based PDF page), percentage (`0`–`100`), and last-read timestamp.
_Avoid_: Bookmark, position, cursor

**Calibre Import Preview**:
The read-only dry-run summary produced from an existing Calibre `metadata.db` showing discoverable **Books**, **Book Formats**, and SHA-256 duplicates before copying files into the **Library**.
_Avoid_: Migration plan, scan report

**Tag**:
A case-insensitive label applied to one or more **Books** for free-form categorization and filtering.
_Avoid_: Label, category, keyword

**Collection**:
A named, user-curated group of **Books** with an SF Symbol icon and optional manual ordering.
_Avoid_: Shelf, folder, playlist, list

**Library Facets**:
The aggregated sidebar counts for the **Library**: totals by **Reading Status**, synced count, **Highlight** count, **Collections**, authors, series, and **Tags**.
_Avoid_: Stats, summary, sidebar counts

### Enrichment

**Metadata Candidate**:
A bibliographic match returned from an online provider (Open Library or Google Books) that can be applied to a **Book** to fill metadata and download a **Cover**.
_Avoid_: Search hit, lookup result, enrichment match

### Device Sync & Clippings

**Device Profile**:
A user-configured target e-reader (such as a Kindle) with its connection settings for USB mount and/or SSH/SFTP **Transport**.
_Avoid_: Kindle config, target device

**Transport**:
The physical or network channel (`usb`, `ssh`, or `auto`) used to transfer **Book Formats** to a **Device Profile** and pull **Clippings** from it.
_Avoid_: Connection mode, sync backend

**Device Sync**:
A record tracking that a specific **Book** and **Book Format** have been transferred to a **Device Profile** at a known remote path.
_Avoid_: Sync state, transfer log

**Clipping**:
A single parsed entry (highlight, note, or bookmark) extracted from a Kindle `My Clippings.txt` file, deduplicated by content fingerprint.
_Avoid_: Annotation, quote, excerpt

**Highlight**:
A persisted **Clipping** stored in the **Library**, optionally linked to a matching **Book**.
_Avoid_: Saved clipping, note record
