# 01: Workspace, strict TypeScript, @folio/schema, and Effect foundation

**What to build:** Unify the repository into a Bun workspace (`packages/schema`, `packages/daemon`, `apps/desktop`) with a shared strict TypeScript base configuration, introduce `@folio/schema` using `effect` (`Schema`) as the single source of truth for all Folio domain models and typed domain errors (replacing `zod`), and add open-source contributor documentation (`README.md` and `CONTRIBUTING.md`).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Root workspace manages `@folio/schema`, `@folio/daemon`, and `apps/desktop` with a single root lockfile and working `bun run typecheck` and `bun test` scripts
- [ ] Shared strict TypeScript base enables `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and `noImplicitOverride` across all packages
- [ ] `@folio/schema` defines Effect Schemas for `Book`, `BookFormat`, `Collection`, `Highlight`, `LibraryFacets`, `MetadataCandidate`, `DeviceProfile`, `DeviceSync`, `SyncStatus`, API request/response payloads, and tagged domain errors
- [ ] `zod` is removed from dependencies and replaced by `effect`
- [ ] `README.md` and `CONTRIBUTING.md` document local setup, architecture, verification commands, and open-source contribution guidelines with zero personal device data or local paths
- [ ] Unit tests verify schema encode/decode round-trips and rejection of invalid payloads
