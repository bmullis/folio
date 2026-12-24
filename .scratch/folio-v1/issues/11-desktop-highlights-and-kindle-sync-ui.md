# 11: Highlights browser & Kindle Sync / Device Profile settings UI

**What to build:** Add the dedicated Highlights view and the Kindle Sync & Device Profile settings view to the NitroUI macOS app, plus per-Book sync/unsync actions with clear status and Calibre-missing guidance.

**Blocked by:** 07: Kindle My Clippings.txt import, Book matching & Highlights API, 09: NitroUI macOS shell, typed FolioClient, sidebar facets & Library browser

**Status:** ready-for-agent

- [ ] Highlights view lists imported Kindle Highlights with instant search, filtering by Book, linked Book navigation, and delete support
- [ ] Kindle Sync & Settings view lets readers configure and save their `DeviceProfile` (name, Transport `auto`/`usb`/`ssh`, USB mount, SSH host/port/user/key), test live device reachability, and trigger one-click `My Clippings.txt` import
- [ ] Per-Book send-to-Kindle and remove-from-Kindle actions show progress, update sync badges/facets, and display clear actionable guidance when Calibre is required but not installed
- [ ] Client/state tests, `bun run typecheck`, and `bun run desktop:build` pass
