# 04: Native macOS FolioReader module (PDFKit + sandboxed WKWebView) & Reader UI

**What to build:** Build the native macOS EPUB and PDF reader (`apps/desktop/Modules/FolioReader`) using Apple `PDFKit` (`PDFView`) and sandboxed `WKWebView`, and wire a full-window Reader view into `apps/desktop` launched from `BookInspector` with persisted **Reading Progress**.

**Blocked by:** 03: Reading Progress persistence & EPUB/PDF reader serving API

**Status:** ready-for-agent

- [ ] App-local NitroUI native module `apps/desktop/Modules/FolioReader` renders PDFs via Apple `PDFKit` (`PDFView`, zoom, page jump, page change callbacks) and EPUBs via sandboxed `WKWebView` (blocking external loads & untrusted scripts while injecting Folio's theme/font-size/scroll-progress bridge)
- [ ] `FolioClient` exposes `getReadingProgress`, `updateReadingProgress`, `getEpubManifest`, `getFormatFileUrl`, and `getEpubResourceUrl`
- [ ] `BookInspector` offers "Read EPUB" / "Read PDF" actions when the Book has an EPUB or PDF Book Format
- [ ] Full-window Reader view provides EPUB chapter TOC drawer, theme (`system`/`light`/`sepia`/`dark`) & font-size controls, PDF zoom/page jump, debounced `ReadingProgress` saving, automatic position restore on reopen, and a "Mark as Finished" prompt at ≥98%
- [ ] Unit tests, `bun run typecheck`, `bun run macos:prepare`, and `bun run desktop:build` pass
