import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import {
  Book,
  CalibreMissingError,
  ConversionError,
  DeviceProfile,
  ErrorResponse,
  ImportBookResponse,
  KindleTransportError,
  LibraryFacets,
  SyncStatus,
  type ActiveTransport,
} from "@folio/schema";
import {
  CalibreConverter,
  CALIBRE_INSTALL_GUIDANCE,
  makeCalibreConverterLayer,
} from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import {
  DEFAULT_DEVICE_PROFILE,
  defaultDeviceProfileFromConfig,
  loadConfig,
} from "../src/config";
import { makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import { createRouter, type HttpRouter } from "../src/http-router";
import {
  KindleTransport,
  KindleTransportLive,
  resolveSshTargetPath,
  resolveUsbTargetPath,
  sanitizeRemoteFileName,
  type KindleTransportShape,
  type UploadResult,
} from "../src/kindle-transport";
import { makeLibraryServiceLayer } from "../src/library-service";
import { MetadataFetcherLive } from "../src/metadata-fetch";

function buildMinimalEpub(title: string, author = "Ada Lovelace"): Uint8Array {
  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
  </metadata>
  <manifest></manifest>
</package>`;

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>`;

  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(containerXml),
    "OEBPS/content.opf": strToU8(opfXml),
  });
}

interface FakeTransportState {
  usbAvailable: boolean;
  sshAvailable: boolean;
  failUploadWith?: KindleTransportError;
  failDeleteWith?: KindleTransportError;
  clippingsText: string;
  readonly uploads: Array<{
    profile: DeviceProfile;
    localPath: string;
    remoteFileName: string;
    transport: ActiveTransport;
    remotePath: string;
  }>;
  readonly deletions: Array<{
    profile: DeviceProfile;
    remotePath: string;
  }>;
}

function makeFakeKindleTransport(
  initial: Partial<FakeTransportState> = {},
): {
  readonly state: FakeTransportState;
  readonly layer: Layer.Layer<KindleTransport>;
} {
  const state: FakeTransportState = {
    usbAvailable: initial.usbAvailable ?? true,
    sshAvailable: initial.sshAvailable ?? false,
    ...(initial.failUploadWith !== undefined
      ? { failUploadWith: initial.failUploadWith }
      : {}),
    ...(initial.failDeleteWith !== undefined
      ? { failDeleteWith: initial.failDeleteWith }
      : {}),
    clippingsText: initial.clippingsText ?? "",
    uploads: [],
    deletions: [],
  };

  const resolveActive = (profile: DeviceProfile): ActiveTransport | null => {
    if (profile.transport === "usb") {
      return state.usbAvailable ? "usb" : null;
    }
    if (profile.transport === "ssh") {
      return state.sshAvailable &&
        profile.sshHost !== null &&
        profile.sshHost.trim().length > 0
        ? "ssh"
        : null;
    }
    if (state.usbAvailable) return "usb";
    if (
      state.sshAvailable &&
      profile.sshHost !== null &&
      profile.sshHost.trim().length > 0
    ) {
      return "ssh";
    }
    return null;
  };

  const impl: KindleTransportShape = {
    probe: (profile) =>
      Effect.sync(() => {
        const sshAvailable =
          state.sshAvailable &&
          profile.sshHost !== null &&
          profile.sshHost.trim().length > 0;
        const activeTransport = resolveActive(profile);
        return {
          connected: activeTransport !== null,
          activeTransport,
          usbAvailable: state.usbAvailable,
          sshAvailable,
          deviceName: profile.name,
          syncedCount: 0,
          calibreAvailable: false,
          message:
            activeTransport === "usb"
              ? `Connected via USB (${profile.usbMount})`
              : activeTransport === "ssh"
                ? `Connected via SSH (${profile.sshUser}@${profile.sshHost ?? ""}:${profile.sshPort})`
                : "Kindle not reachable",
        };
      }),

    uploadFile: (profile, localPath, remoteFileName) => {
      if (state.failUploadWith !== undefined) {
        return Effect.fail(state.failUploadWith);
      }
      const active = resolveActive(profile);
      if (active === null) {
        return Effect.fail(
          new KindleTransportError({
            message: "Kindle is not connected",
            transport: profile.transport,
          }),
        );
      }
      const remotePath =
        active === "usb"
          ? path.join(profile.usbMount, "documents", "Folio", remoteFileName)
          : path.posix.join(
              profile.remoteRoot,
              "documents",
              "Folio",
              remoteFileName,
            );
      state.uploads.push({
        profile,
        localPath,
        remoteFileName,
        transport: active,
        remotePath,
      });
      const result: UploadResult = { remotePath, transport: active };
      return Effect.succeed(result);
    },

    deleteFile: (profile, remotePath) => {
      if (state.failDeleteWith !== undefined) {
        return Effect.fail(state.failDeleteWith);
      }
      const active = resolveActive(profile);
      if (active === null) {
        return Effect.fail(
          new KindleTransportError({
            message: "Kindle is not connected",
            transport: profile.transport,
          }),
        );
      }
      state.deletions.push({ profile, remotePath });
      return Effect.void;
    },

    readClippings: (profile) => {
      const active = resolveActive(profile);
      if (active === null) {
        return Effect.fail(
          new KindleTransportError({
            message: "Kindle is not connected",
            transport: profile.transport,
          }),
        );
      }
      return Effect.succeed(state.clippingsText);
    },
  };

  return {
    state,
    layer: Layer.succeed(KindleTransport, impl),
  };
}

interface FakeCalibreState {
  available: boolean;
  failWith?: CalibreMissingError | ConversionError;
  readonly conversions: Array<{ inputPath: string; outputPath: string }>;
}

function makeFakeCalibreConverter(
  initial: Partial<FakeCalibreState> = {},
): {
  readonly state: FakeCalibreState;
  readonly layer: Layer.Layer<CalibreConverter>;
} {
  const state: FakeCalibreState = {
    available: initial.available ?? true,
    ...(initial.failWith !== undefined ? { failWith: initial.failWith } : {}),
    conversions: [],
  };

  const layer = Layer.succeed(CalibreConverter, {
    isAvailable: () => Effect.sync(() => state.available),
    convert: (inputPath, outputPath) => {
      if (state.failWith !== undefined) {
        return Effect.fail(state.failWith);
      }
      if (!state.available) {
        return Effect.fail(
          new CalibreMissingError({
            message: CALIBRE_INSTALL_GUIDANCE,
            searchedPaths: ["/opt/homebrew/bin/ebook-convert"],
          }),
        );
      }
      state.conversions.push({ inputPath, outputPath });
      return Effect.tryPromise({
        try: async () => {
          await fsp.mkdir(path.dirname(outputPath), { recursive: true });
          await fsp.writeFile(
            outputPath,
            new Uint8Array(Buffer.from(`AZW3_CONVERTED_FROM:${path.basename(inputPath)}`)),
          );
        },
        catch: (cause) =>
          new ConversionError({
            message: cause instanceof Error ? cause.message : String(cause),
            sourceFormat: "epub",
            targetFormat: "azw3",
          }),
      });
    },
  });

  return { state, layer };
}

interface SyncTestHarness {
  readonly db: Database;
  readonly router: HttpRouter;
  readonly tempDir: string;
  readonly transportState: FakeTransportState;
  readonly calibreState: FakeCalibreState;
  readonly cleanup: () => Promise<void>;
}

function makeHarness(options: {
  readonly transport?: Partial<FakeTransportState>;
  readonly calibre?: Partial<FakeCalibreState>;
  readonly defaultDeviceProfile?: DeviceProfile;
} = {}): SyncTestHarness {
  const db = new Database(":memory:");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-kindle-sync-"));
  const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
  const storageLayer = makeFileStorageLayer({
    booksDir: path.join(tempDir, "books"),
    coversDir: path.join(tempDir, "covers"),
  });
  const fakeTransport = makeFakeKindleTransport(options.transport);
  const fakeCalibre = makeFakeCalibreConverter(options.calibre);

  const serviceLayer = makeLibraryServiceLayer({
    dataDir: tempDir,
    version: "0.1.0",
    ...(options.defaultDeviceProfile !== undefined
      ? { defaultDeviceProfile: options.defaultDeviceProfile }
      : {}),
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        repoLayer,
        storageLayer,
        EpubExtractorLive,
        MetadataFetcherLive,
        fakeCalibre.layer,
        CalibreImporterLive.pipe(
          Layer.provide(Layer.mergeAll(repoLayer, storageLayer)),
        ),
        fakeTransport.layer,
      ),
    ),
  );

  const router = createRouter(serviceLayer);

  return {
    db,
    router,
    tempDir,
    transportState: fakeTransport.state,
    calibreState: fakeCalibre.state,
    cleanup: async () => {
      await router.dispose();
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

async function importFileViaMultipart(
  router: HttpRouter,
  fileName: string,
  bytes: Uint8Array,
): Promise<Book> {
  const form = new FormData();
  form.set("file", new File([Buffer.from(bytes)], fileName));
  const res = await router.handle(
    new Request("http://127.0.0.1:4747/api/books/import", {
      method: "POST",
      body: form,
    }),
  );
  expect(res.status).toBe(201);
  const decoded = Schema.decodeUnknownSync(ImportBookResponse)(await res.json());
  return decoded.book;
}

describe("Device Profile & Kindle Sync API", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn !== undefined) {
        await fn();
      }
    }
  });

  test("GET/PUT /api/device/profile uses zero personal defaults, respects config overrides, and persists in SQLite", async () => {
    const configDefaults = defaultDeviceProfileFromConfig(
      loadConfig({
        kindleName: "Test Reader",
        kindleHost: "192.0.2.10",
        sshPort: 2222,
        sshUser: "root",
        usbMount: "/Volumes/Kindle",
      }),
    );

    const h = makeHarness({ defaultDeviceProfile: configDefaults });
    cleanups.push(h.cleanup);

    // Generic DEFAULT_DEVICE_PROFILE itself has zero personal defaults
    expect(DEFAULT_DEVICE_PROFILE.name).toBe("Kindle");
    expect(DEFAULT_DEVICE_PROFILE.sshHost).toBeNull();
    expect(DEFAULT_DEVICE_PROFILE.sshKeyPath).toBeNull();

    // Before saving in DB, GET returns config-derived defaults
    const initialRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile"),
    );
    expect(initialRes.status).toBe(200);
    const initial = Schema.decodeUnknownSync(DeviceProfile)(
      await initialRes.json(),
    );
    expect(initial.name).toBe("Test Reader");
    expect(initial.sshHost).toBe("192.0.2.10");
    expect(initial.updatedAt).toBeUndefined();

    // PUT persists partial update in SQLite
    const putRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Paperwhite",
          transport: "ssh",
          sshHost: "198.51.100.42",
          sshPort: 2200,
          sshKeyPath: "/tmp/test-key",
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const saved = Schema.decodeUnknownSync(DeviceProfile)(await putRes.json());
    expect(saved.name).toBe("Paperwhite");
    expect(saved.transport).toBe("ssh");
    expect(saved.sshHost).toBe("198.51.100.42");
    expect(saved.sshPort).toBe(2200);
    expect(saved.sshKeyPath).toBe("/tmp/test-key");
    expect(saved.updatedAt).toBeDefined();

    // Subsequent GET reads persisted SQLite row, not config defaults
    const getRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile"),
    );
    expect(getRes.status).toBe(200);
    const reloaded = Schema.decodeUnknownSync(DeviceProfile)(
      await getRes.json(),
    );
    expect(reloaded).toEqual(saved);

    // Clearing sshHost with whitespace normalizes to null
    const clearRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sshHost: "   ", sshKeyPath: null }),
      }),
    );
    expect(clearRes.status).toBe(200);
    const cleared = Schema.decodeUnknownSync(DeviceProfile)(
      await clearRes.json(),
    );
    expect(cleared.sshHost).toBeNull();
    expect(cleared.sshKeyPath).toBeNull();
    expect(cleared.name).toBe("Paperwhite");

    // Invalid payload returns 400
    const badRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sshPort: 99999 }),
      }),
    );
    expect(badRes.status).toBe(400);
    const badErr = Schema.decodeUnknownSync(ErrorResponse)(await badRes.json());
    expect(badErr.error).toBe("ValidationError");
  });

  test("GET /api/device/status handles USB, SSH, auto fallback, and disconnected states", async () => {
    const h = makeHarness({
      transport: { usbAvailable: true, sshAvailable: true },
      calibre: { available: true },
    });
    cleanups.push(h.cleanup);

    // Configure SSH host while transport is auto
    await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "My Kindle",
          transport: "auto",
          sshHost: "192.0.2.55",
        }),
      }),
    );

    // Auto prefers USB when both USB and SSH are available
    let statusRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/status"),
    );
    expect(statusRes.status).toBe(200);
    let status = Schema.decodeUnknownSync(SyncStatus)(await statusRes.json());
    expect(status.connected).toBe(true);
    expect(status.activeTransport).toBe("usb");
    expect(status.usbAvailable).toBe(true);
    expect(status.sshAvailable).toBe(true);
    expect(status.calibreAvailable).toBe(true);
    expect(status.deviceName).toBe("My Kindle");
    expect(status.syncedCount).toBe(0);

    // Auto falls back to SSH when USB is disconnected
    h.transportState.usbAvailable = false;
    statusRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/status"),
    );
    status = Schema.decodeUnknownSync(SyncStatus)(await statusRes.json());
    expect(status.connected).toBe(true);
    expect(status.activeTransport).toBe("ssh");
    expect(status.usbAvailable).toBe(false);
    expect(status.sshAvailable).toBe(true);

    // Explicit usb preference reports disconnected when USB is unavailable even if SSH is up
    await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transport: "usb" }),
      }),
    );
    statusRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/status"),
    );
    status = Schema.decodeUnknownSync(SyncStatus)(await statusRes.json());
    expect(status.connected).toBe(false);
    expect(status.activeTransport).toBeNull();

    // Disconnected when neither USB nor SSH is available
    await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transport: "auto" }),
      }),
    );
    h.transportState.sshAvailable = false;
    statusRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/status"),
    );
    status = Schema.decodeUnknownSync(SyncStatus)(await statusRes.json());
    expect(status.connected).toBe(false);
    expect(status.activeTransport).toBeNull();
    expect(status.usbAvailable).toBe(false);
    expect(status.sshAvailable).toBe(false);
  });

  test("POST /api/books/:id/sync converts EPUB to cached AZW3 once and reuses cached AZW3 on subsequent syncs", async () => {
    const h = makeHarness({
      transport: { usbAvailable: true, sshAvailable: false },
      calibre: { available: true },
    });
    cleanups.push(h.cleanup);

    const epubBytes = buildMinimalEpub("Dune", "Frank Herbert");
    const imported = await importFileViaMultipart(h.router, "dune.epub", epubBytes);
    expect(imported.formats.map((f) => f.format)).toEqual(["epub"]);
    expect(imported.syncedToKindle).toBe(false);

    // First sync converts EPUB -> AZW3, caches AZW3 format, and uploads AZW3
    const firstSyncRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${imported.id}/sync`, {
        method: "POST",
      }),
    );
    expect(firstSyncRes.status).toBe(200);
    const firstSynced = Schema.decodeUnknownSync(Book)(
      await firstSyncRes.json(),
    );
    expect(firstSynced.syncedToKindle).toBe(true);
    expect(firstSynced.kindleRemotePath).toBe("/Volumes/Kindle/documents/Folio/dune.azw3");
    expect(firstSynced.formats.map((f) => f.format).sort()).toEqual([
      "azw3",
      "epub",
    ]);
    expect(h.calibreState.conversions.length).toBe(1);
    expect(h.transportState.uploads.length).toBe(1);
    expect(h.transportState.uploads[0]?.remoteFileName).toBe("dune.azw3");

    const cachedAzw3 = firstSynced.formats.find((f) => f.format === "azw3");
    expect(cachedAzw3).toBeDefined();
    expect(fs.existsSync(cachedAzw3?.filePath ?? "")).toBe(true);

    // Facets and device status reflect syncedCount === 1
    const facetsRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/facets"),
    );
    const facets = Schema.decodeUnknownSync(LibraryFacets)(
      await facetsRes.json(),
    );
    expect(facets.syncedCount).toBe(1);

    // Second sync reuses cached AZW3 without re-invoking CalibreConverter
    const secondSyncRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${imported.id}/sync`, {
        method: "POST",
      }),
    );
    expect(secondSyncRes.status).toBe(200);
    expect(h.calibreState.conversions.length).toBe(1);
    expect(h.transportState.uploads.length).toBe(2);
    expect(h.transportState.uploads[1]?.localPath).toBe(cachedAzw3?.filePath);
  });

  test("POST /api/books/:id/sync returns 422 CalibreMissingError with actionable guidance when Calibre is missing and only EPUB exists", async () => {
    const h = makeHarness({
      transport: { usbAvailable: true },
      calibre: { available: false },
    });
    cleanups.push(h.cleanup);

    const epubBytes = buildMinimalEpub("Neuromancer", "William Gibson");
    const imported = await importFileViaMultipart(
      h.router,
      "neuromancer.epub",
      epubBytes,
    );

    const syncRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${imported.id}/sync`, {
        method: "POST",
      }),
    );
    expect(syncRes.status).toBe(422);
    const err = Schema.decodeUnknownSync(ErrorResponse)(await syncRes.json());
    expect(err.error).toBe("CalibreMissingError");
    expect(err.message).toContain("ebook-convert");
    expect(err.message).toContain("Calibre");

    // Book remains unsynced and no upload was attempted
    expect(h.transportState.uploads.length).toBe(0);
    const bookRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${imported.id}`),
    );
    const book = Schema.decodeUnknownSync(Book)(await bookRes.json());
    expect(book.syncedToKindle).toBe(false);
    expect(book.kindleRemotePath).toBeNull();

    // A Kindle-native format (e.g. PDF) still syncs fine without Calibre
    const pdfBook = await importFileViaMultipart(
      h.router,
      "manual.pdf",
      new Uint8Array(Buffer.from("%PDF-1.4 sample")),
    );
    const pdfSyncRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${pdfBook.id}/sync`, {
        method: "POST",
      }),
    );
    expect(pdfSyncRes.status).toBe(200);
    const syncedPdf = Schema.decodeUnknownSync(Book)(await pdfSyncRes.json());
    expect(syncedPdf.syncedToKindle).toBe(true);
    expect(h.transportState.uploads.length).toBe(1);
    expect(h.transportState.uploads[0]?.remoteFileName).toBe("manual.pdf");
  });

  test("DELETE /api/books/:id/sync removes remote file, clears DeviceSync, and updates facets syncedCount", async () => {
    const h = makeHarness({
      transport: { usbAvailable: true },
      calibre: { available: true },
    });
    cleanups.push(h.cleanup);

    const epubBytes = buildMinimalEpub("The Dispossessed", "Ursula K. Le Guin");
    const imported = await importFileViaMultipart(
      h.router,
      "dispossessed.epub",
      epubBytes,
    );

    const syncRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${imported.id}/sync`, {
        method: "POST",
      }),
    );
    expect(syncRes.status).toBe(200);
    const synced = Schema.decodeUnknownSync(Book)(await syncRes.json());
    expect(synced.syncedToKindle).toBe(true);

    // Unsync book
    const unsyncRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${imported.id}/sync`, {
        method: "DELETE",
      }),
    );
    expect(unsyncRes.status).toBe(200);
    const unsynced = Schema.decodeUnknownSync(Book)(await unsyncRes.json());
    expect(unsynced.syncedToKindle).toBe(false);
    expect(unsynced.kindleRemotePath).toBeNull();
    expect(synced.kindleRemotePath).not.toBeNull();
    expect(h.transportState.deletions.length).toBe(1);
    expect(h.transportState.deletions[0]?.remotePath).toBe(
      synced.kindleRemotePath ?? undefined,
    );

    // Facets and device status show syncedCount === 0
    const facetsRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/facets"),
    );
    const facets = Schema.decodeUnknownSync(LibraryFacets)(
      await facetsRes.json(),
    );
    expect(facets.syncedCount).toBe(0);

    const statusRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/device/status"),
    );
    const status = Schema.decodeUnknownSync(SyncStatus)(await statusRes.json());
    expect(status.syncedCount).toBe(0);
  });

  test("maps error conditions and unsupported HTTP methods cleanly on device and sync endpoints", async () => {
    const h = makeHarness({
      transport: {
        usbAvailable: false,
        sshAvailable: false,
      },
      calibre: { available: true },
    });
    cleanups.push(h.cleanup);

    // 404 on syncing nonexistent book
    const missingRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/books/9999/sync", {
        method: "POST",
      }),
    );
    expect(missingRes.status).toBe(404);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await missingRes.json()).error,
    ).toBe("BookNotFoundError");

    // 400 when book has no formats
    const createRes = await h.router.handle(
      new Request("http://127.0.0.1:4747/api/books", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Metadata Only" }),
      }),
    );
    const metaBook = Schema.decodeUnknownSync(Book)(await createRes.json());
    const noFormatRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${metaBook.id}/sync`, {
        method: "POST",
      }),
    );
    expect(noFormatRes.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await noFormatRes.json()).error,
    ).toBe("ValidationError");

    // 502 when Kindle is unreachable during upload
    const pdfBook = await importFileViaMultipart(
      h.router,
      "guide.pdf",
      new Uint8Array(Buffer.from("%PDF-1.4 guide")),
    );
    const transportErrRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${pdfBook.id}/sync`, {
        method: "POST",
      }),
    );
    expect(transportErrRes.status).toBe(502);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await transportErrRes.json())
        .error,
    ).toBe("KindleTransportError");

    // 502 on ConversionError
    h.transportState.usbAvailable = true;
    h.calibreState.failWith = new ConversionError({
      message: "ebook-convert crashed",
      sourceFormat: "epub",
      targetFormat: "azw3",
    });
    const epubBook = await importFileViaMultipart(
      h.router,
      "broken.epub",
      buildMinimalEpub("Broken"),
    );
    const convErrRes = await h.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${epubBook.id}/sync`, {
        method: "POST",
      }),
    );
    expect(convErrRes.status).toBe(502);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await convErrRes.json()).error,
    ).toBe("ConversionError");

    // 405 on unsupported methods
    expect(
      (
        await h.router.handle(
          new Request("http://127.0.0.1:4747/api/device/profile", {
            method: "DELETE",
          }),
        )
      ).status,
    ).toBe(405);
    expect(
      (
        await h.router.handle(
          new Request("http://127.0.0.1:4747/api/device/status", {
            method: "POST",
          }),
        )
      ).status,
    ).toBe(405);
    expect(
      (
        await h.router.handle(
          new Request(`http://127.0.0.1:4747/api/books/${pdfBook.id}/sync`, {
            method: "GET",
          }),
        )
      ).status,
    ).toBe(405);
  });

  test("KindleTransportLive handles USB probe, upload, clippings read, and delete against a local mount directory", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "folio-usb-live-"));
    cleanups.push(async () => {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    });

    const usbMount = path.join(tempRoot, "KindleMount");
    const sourceFile = path.join(tempRoot, "sample.azw3");
    fs.writeFileSync(sourceFile, "FAKE_AZW3_BYTES");

    const profile: DeviceProfile = {
      ...DEFAULT_DEVICE_PROFILE,
      transport: "usb",
      usbMount,
    };

    // Disconnected before mount dir exists
    const disconnectedStatus = await Effect.runPromise(
      Effect.gen(function* () {
        const transport = yield* KindleTransport;
        return yield* transport.probe(profile);
      }).pipe(Effect.provide(KindleTransportLive)),
    );
    expect(disconnectedStatus.connected).toBe(false);
    expect(disconnectedStatus.usbAvailable).toBe(false);
    expect(disconnectedStatus.activeTransport).toBeNull();

    // Create mount dir & clippings file
    fs.mkdirSync(path.join(usbMount, "documents"), { recursive: true });
    fs.writeFileSync(
      path.join(usbMount, "documents", "My Clippings.txt"),
      "Sample Kindle Clipping\n==========\n",
      "utf8",
    );

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const transport = yield* KindleTransport;
        const status = yield* transport.probe(profile);
        const uploaded = yield* transport.uploadFile(
          profile,
          sourceFile,
          "sample.azw3",
        );
        const clippings = yield* transport.readClippings(profile);
        const existsBeforeDelete = fs.existsSync(uploaded.remotePath);
        yield* transport.deleteFile(profile, uploaded.remotePath);
        const existsAfterDelete = fs.existsSync(uploaded.remotePath);
        return {
          status,
          uploaded,
          clippings,
          existsBeforeDelete,
          existsAfterDelete,
        };
      }).pipe(Effect.provide(KindleTransportLive)),
    );

    expect(result.status.connected).toBe(true);
    expect(result.status.usbAvailable).toBe(true);
    expect(result.status.activeTransport).toBe("usb");
    expect(result.uploaded.transport).toBe("usb");
    expect(result.uploaded.remotePath).toBe(
      path.join(usbMount, "documents", "Folio", "sample.azw3"),
    );
    expect(result.clippings).toContain("Sample Kindle Clipping");
    expect(result.existsBeforeDelete).toBe(true);
    expect(result.existsAfterDelete).toBe(false);
  });

  test("KindleTransport path confinement rejects traversal and external paths for USB and SSH, and sanitizes filenames", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "folio-confine-"));
    cleanups.push(async () => {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    });

    const usbMount = path.join(tempRoot, "KindleMount");
    fs.mkdirSync(path.join(usbMount, "documents", "Folio"), { recursive: true });

    const usbProfile: DeviceProfile = {
      ...DEFAULT_DEVICE_PROFILE,
      transport: "usb",
      usbMount,
      remoteRoot: "/mnt/us",
    };

    const sshProfile: DeviceProfile = {
      ...DEFAULT_DEVICE_PROFILE,
      transport: "ssh",
      usbMount,
      sshHost: "192.0.2.10",
      remoteRoot: "/mnt/us",
    };

    // Valid confined paths resolve cleanly
    expect(
      resolveUsbTargetPath(usbProfile, "documents/Folio/book.azw3"),
    ).toBe(path.join(usbMount, "documents", "Folio", "book.azw3"));
    expect(
      resolveUsbTargetPath(usbProfile, "/mnt/us/documents/Folio/book.azw3"),
    ).toBe(path.join(usbMount, "documents", "Folio", "book.azw3"));
    expect(
      resolveSshTargetPath(sshProfile, "documents/Folio/book.azw3"),
    ).toBe("/mnt/us/documents/Folio/book.azw3");
    expect(
      resolveSshTargetPath(sshProfile, "/mnt/us/documents/Folio/book.azw3"),
    ).toBe("/mnt/us/documents/Folio/book.azw3");

    // Traversal and external paths are rejected
    const badPaths = [
      "../../etc/passwd",
      "/etc/passwd",
      "/mnt/us/../../etc/passwd",
      "/mnt/us",
      "",
    ];

    for (const badPath of badPaths) {
      expect(resolveUsbTargetPath(usbProfile, badPath)).toBeNull();
      expect(resolveSshTargetPath(sshProfile, badPath)).toBeNull();

      const usbExit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const transport = yield* KindleTransport;
          return yield* transport.deleteFile(usbProfile, badPath);
        }).pipe(Effect.provide(KindleTransportLive)),
      );
      expect(usbExit._tag).toBe("Failure");

      const sshExit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const transport = yield* KindleTransport;
          return yield* transport.deleteFile(sshProfile, badPath);
        }).pipe(Effect.provide(KindleTransportLive)),
      );
      expect(sshExit._tag).toBe("Failure");
    }

    // sanitizeRemoteFileName guards against '.', '..', and empty names
    expect(sanitizeRemoteFileName(".")).toBe("book.azw3");
    expect(sanitizeRemoteFileName("..")).toBe("book.azw3");
    expect(sanitizeRemoteFileName("")).toBe("book.azw3");
    expect(sanitizeRemoteFileName("../nested/dune.azw3")).toBe("dune.azw3");
  });

  test("makeCalibreConverterLayer returns CalibreMissingError when ebook-convert is unavailable", async () => {
    const missingLayer = makeCalibreConverterLayer({
      calibreBinDir: "/nonexistent/calibre-bin-dir",
      resolveBinary: () => null,
    });

    const available = await Effect.runPromise(
      Effect.gen(function* () {
        const converter = yield* CalibreConverter;
        return yield* converter.isAvailable();
      }).pipe(Effect.provide(missingLayer)),
    );
    expect(available).toBe(false);

    const err = await Effect.runPromise(
      Effect.gen(function* () {
        const converter = yield* CalibreConverter;
        return yield* Effect.flip(
          converter.convert("/tmp/in.epub", "/tmp/out.azw3"),
        );
      }).pipe(Effect.provide(missingLayer)),
    );
    expect(err._tag).toBe("CalibreMissingError");
    expect(err.message).toContain("ebook-convert");
    if (err._tag === "CalibreMissingError") {
      expect(err.searchedPaths).toContain(
        "/nonexistent/calibre-bin-dir/ebook-convert",
      );
    }
  });
});
