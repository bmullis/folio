# Native macOS Reader Using Apple PDFKit and Sandboxed WKWebView

The built-in macOS reader is implemented as an app-local NitroUI native module (`apps/desktop/Modules/FolioReader`) backed by Apple's `PDFKit` (`PDFView`) for PDF **Book Formats** and a sandboxed `WKWebView` for EPUB **Book Formats**. EPUB resources are served from a local extracted/streamed reader endpoint or custom URL scheme with JavaScript disabled for untrusted scripts (only Folio's own reader bridge script runs) to support typography themes, font sizing, chapter TOC navigation, and **Reading Progress** reporting.

## Considered Options

- **Pure JS/React text-only renderer**: Drops EPUB CSS layout, images, tables, footnotes, and native PDF rendering.
- **External Preview.app / Apple Books handoff**: Cannot persist **Reading Progress** or provide a cohesive native Folio reading experience.

## Consequences

- `bun run macos:prepare` and `bun run desktop:build` must validate Swift compilation of `Modules/FolioReader` on every reader ticket.
- All reader state and **Reading Progress** persistence still flow through `@folio/schema` and `@folio/daemon` so tests remain fast and deterministic.
