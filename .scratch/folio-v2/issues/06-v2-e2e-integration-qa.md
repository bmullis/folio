# 06: V2 End-to-End Integration & Live macOS Walkthrough QA

**What to build:** Verify and polish the complete V2 experience end-to-end across all three tracks: cold single-click `Folio.app` launch with auto-spawned daemon, Calibre library preview & bulk import, and reading imported EPUB and PDF Books in `FolioReader` with persisted **Reading Progress** across restarts.

**Blocked by:** 02: Calibre Import UI (folder picker, dry-run preview & import summary), 04: Native macOS FolioReader module (PDFKit + sandboxed WKWebView) & Reader UI, 05: Swift DaemonSupervisor in AppDelegate & FolioDaemon native bridge

**Status:** ready-for-agent

- [ ] Cold-launching `desktop.app` with no pre-running daemon automatically spawns `@folio/daemon`, connects cleanly, and stops the daemon on quit
- [ ] Calibre Import preview & import flow imports a fixture Calibre library cleanly into Folio and refreshes the Library browser
- [ ] Opening an EPUB and a PDF Book in `FolioReader` renders natively, persists Reading Progress to SQLite, and restores position on reopen
- [ ] `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, and `bun run desktop:build` all pass cleanly on `main`
