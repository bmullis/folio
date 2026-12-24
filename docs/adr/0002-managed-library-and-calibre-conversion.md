# Managed Local Library with Cached Calibre Conversion for Stock Kindle

Folio copies imported ebook files into a managed `~/Folio Library/books/<id>/<slug>.<ext>` directory (deduplicated by SHA-256) rather than referencing external paths in place. When syncing a Book to a stock Kindle that only has an EPUB Book Format, Folio converts it to AZW3 via Calibre's `ebook-convert` CLI when available and caches the resulting AZW3 Book Format in the Library; if Calibre is not installed and no Kindle-native format exists, sync fails with an actionable error.

## Considered Options

- **Reference files in place**: Avoids disk duplication, but breaks whenever the user moves, renames, or deletes files in Finder or Downloads.
- **Always send raw EPUB without conversion**: Works only for KOReader or Amazon's cloud Send-to-Kindle pipeline, not direct USB/SSH sideloading to stock Kindle firmware.

## Consequences

- EPUB ingestion works with zero external dependencies (using `fflate`).
- Calibre is strictly an optional dependency required only when format conversion (e.g., EPUB to AZW3) is needed.
