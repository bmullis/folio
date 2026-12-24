# 06: Device Profile settings & Kindle USB/SSH Transport with Calibre conversion

**What to build:** Persist a configurable `DeviceProfile` in SQLite (with zero hardcoded personal defaults), detect Kindle reachability over USB or SSH, automatically convert EPUB to AZW3 via `ebook-convert` when needed for stock Kindle (caching the AZW3 Book Format), and support sending and removing Books on the Kindle with Device Sync tracking.

**Blocked by:** 03: Managed ebook ingestion (EPUB extraction, file storage & Covers)

**Status:** ready-for-agent

- [ ] `GET /api/device/profile` and `PUT /api/device/profile` persist and validate `DeviceProfile` settings in SQLite with optional env overrides and no hardcoded personal defaults
- [ ] `CalibreConverter` Effect service locates `ebook-convert`, converts EPUB to AZW3 when needed, caches the AZW3 `BookFormat` in the Library, and returns a typed actionable error if Calibre is missing and no Kindle-native format exists
- [ ] `KindleTransport` Effect service supports `usb`, `ssh`, and `auto` Transport selection, connection probing, file upload, and remote file deletion
- [ ] HTTP daemon exposes `GET /api/device/status`, `POST /api/books/:id/sync`, and `DELETE /api/books/:id/sync`, updating `DeviceSync` records and `GET /api/facets` synced counts
- [ ] Behavior tests verify USB/SSH fallback, cached AZW3 conversion, missing-Calibre actionable error, and sync/unsync state via fake `KindleTransport` and `CalibreConverter` Layers
