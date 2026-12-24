import { describe, expect, test } from "bun:test";
import { Effect, Either, JSONSchema, Schema } from "effect";
import {
  ApplyMetadataInput,
  AuditBookSummary,
  BatchUpdateBookError,
  Book,
  BookFormat,
  BookNotFoundError,
  CalibreImportItemError,
  CalibreImportPreview,
  CalibreImportRequest,
  CalibreImportResult,
  CalibreMissingError,
  Collection,
  CollectionBooksInput,
  CollectionNotFoundError,
  ConversionError,
  CreateBookInput,
  CreateCollectionInput,
  DatabaseError,
  DeviceProfile,
  DeviceSync,
  EpubManifest,
  EpubSpineItem,
  EpubTocItem,
  ErrorResponse,
  FolioError,
  HealthResponse,
  Highlight,
  HighlightNotFoundError,
  ImportBookResponse,
  ImportClippingsInput,
  ImportClippingsResult,
  ImportFolderFileOutcome,
  ImportFolderResult,
  KindleTransportError,
  LibraryAuditReport,
  LibraryFacets,
  ListBooksQuery,
  ListHighlightsQuery,
  McpApplyMetadataInput,
  McpBatchUpdateBooksInput,
  McpBatchUpdateBooksOutput,
  McpDeleteBookInput,
  McpDeleteHighlightInput,
  McpDeleteHighlightOutput,
  McpEmptyInput,
  McpGetBookInput,
  McpGetBookTocInput,
  McpGetBookTocOutput,
  McpImportBookInput,
  McpImportFolderInput,
  McpListBooksOutput,
  McpListCollectionsOutput,
  McpListHighlightsOutput,
  McpManageCollectionInput,
  McpReadBookChapterInput,
  McpReadBookChapterOutput,
  McpSearchMetadataOutput,
  McpSyncBookInput,
  McpUpdateBookInput,
  McpUpdateReadingProgressInput,
  MetadataCandidate,
  MetadataFetchError,
  MetadataSearchQuery,
  ReaderMode,
  ReadingProgress,
  ReadingStatus,
  StorageError,
  SyncBookInput,
  SyncStatus,
  TransportPreference,
  UpdateBookInput,
  UpdateCollectionInput,
  UpdateDeviceProfileInput,
  UpdateReadingProgressInput,
  ValidationError,
} from "../src/index";

describe("@folio/schema domain entities", () => {
  test("round-trips Book and BookFormat", () => {
    const format = Schema.decodeUnknownSync(BookFormat)({
      id: 1,
      bookId: 42,
      format: "epub",
      filePath: "/library/books/42/dune.epub",
      sizeBytes: 1_234_567,
      sha256: "abc123def456",
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    expect(Schema.encodeSync(BookFormat)(format)).toEqual(format);

    const book = Schema.decodeUnknownSync(Book)({
      id: 42,
      title: "Dune",
      sortTitle: "dune",
      authors: ["Frank Herbert"],
      series: "Dune",
      seriesIndex: 1,
      description: "Desert planet politics and ecology.",
      publisher: "Chilton Books",
      publishedDate: "1965",
      language: "en",
      isbn: "9780441172719",
      rating: 5,
      readingStatus: "finished",
      coverPath: "/library/covers/book-42.jpg",
      hasCover: true,
      tags: ["sci-fi", "classic"],
      collectionIds: [1],
      collectionNames: ["Favorites"],
      formats: [format],
      syncedToKindle: true,
      kindleRemotePath: "/mnt/us/documents/dune.azw3",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    });

    expect(book.title).toBe("Dune");
    expect(book.formats).toHaveLength(1);
    expect(Schema.encodeSync(Book)(book)).toEqual(book);
  });

  test("rejects invalid Book fields", () => {
    const validBase = {
      id: 1,
      title: "Valid Title",
      sortTitle: "valid title",
      authors: ["Author"],
      series: null,
      seriesIndex: null,
      description: null,
      publisher: null,
      publishedDate: null,
      language: null,
      isbn: null,
      rating: null,
      readingStatus: "unread",
      coverPath: null,
      hasCover: false,
      tags: [],
      collectionIds: [],
      collectionNames: [],
      formats: [],
      syncedToKindle: false,
      kindleRemotePath: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(Book)({ ...validBase, title: "" }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(Book)({ ...validBase, rating: 6 }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(Book)({ ...validBase, rating: -1 }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(Book)({
          ...validBase,
          readingStatus: "archived",
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(BookFormat)({
          id: 1,
          bookId: 1,
          format: "epub",
          filePath: "/books/1/a.epub",
          sizeBytes: -10,
          sha256: null,
          createdAt: "2026-01-01T00:00:00.000Z",
        }),
      ),
    ).toBe(true);
  });

  test("round-trips Collection, Highlight, and LibraryFacets", () => {
    const collection = Schema.decodeUnknownSync(Collection)({
      id: 3,
      name: "Weekend Reads",
      symbolName: "book.closed",
      bookCount: 2,
      bookIds: [10, 11],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(Schema.encodeSync(Collection)(collection)).toEqual(collection);

    const highlight = Schema.decodeUnknownSync(Highlight)({
      id: 7,
      bookId: 42,
      bookTitle: "Dune",
      author: "Frank Herbert",
      clippingType: "highlight",
      location: "120-124",
      page: "18",
      addedAt: "2026-01-03T12:00:00.000Z",
      content: "I must not fear.",
      fingerprint: "0123456789abcdef0123456789abcdef",
      createdAt: "2026-01-03T12:05:00.000Z",
    });
    expect(Schema.encodeSync(Highlight)(highlight)).toEqual(highlight);

    const facets = Schema.decodeUnknownSync(LibraryFacets)({
      totalBooks: 10,
      readingCount: 2,
      unreadCount: 5,
      finishedCount: 3,
      syncedCount: 4,
      highlightsCount: 19,
      collections: [
        { id: 3, name: "Weekend Reads", symbolName: "book.closed", bookCount: 2 },
      ],
      authors: [{ name: "Frank Herbert", count: 2 }],
      series: [{ name: "Dune", count: 2 }],
      tags: [{ name: "sci-fi", count: 4 }],
    });
    expect(Schema.encodeSync(LibraryFacets)(facets)).toEqual(facets);
  });

  test("round-trips MetadataCandidate with optional fields omitted or present", () => {
    const minimal = Schema.decodeUnknownSync(MetadataCandidate)({
      source: "openlibrary",
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
      tags: ["sci-fi"],
    });
    expect(minimal.publisher).toBeUndefined();
    expect(Schema.encodeSync(MetadataCandidate)(minimal)).toEqual(minimal);

    const full = Schema.decodeUnknownSync(MetadataCandidate)({
      source: "googlebooks",
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
      publisher: "Ace Books",
      publishedDate: "1969",
      description: "A Hainish Cycle novel.",
      isbn: "9780441478125",
      tags: ["sci-fi"],
      coverUrl: "https://example.org/cover.jpg",
    });
    expect(full.coverUrl).toBe("https://example.org/cover.jpg");
    expect(Schema.encodeSync(MetadataCandidate)(full)).toEqual(full);

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(MetadataCandidate)({
          source: "goodreads",
          title: "Invalid Source",
          authors: [],
          tags: [],
        }),
      ),
    ).toBe(true);
  });

  test("round-trips DeviceProfile, DeviceSync, and SyncStatus", () => {
    const profile = Schema.decodeUnknownSync(DeviceProfile)({
      name: "My E-Reader",
      transport: "auto",
      readerMode: "stock",
      usbMount: "/Volumes/Kindle",
      sshHost: null,
      sshPort: 2222,
      sshUser: "root",
      sshKeyPath: null,
      remoteRoot: "/mnt/us",
    });
    expect(Schema.encodeSync(DeviceProfile)(profile)).toEqual(profile);

    const sync = Schema.decodeUnknownSync(DeviceSync)({
      bookId: 42,
      deviceName: "My E-Reader",
      remotePath: "/mnt/us/documents/dune.azw3",
      format: "azw3",
      syncedAt: "2026-01-04T00:00:00.000Z",
    });
    expect(Schema.encodeSync(DeviceSync)(sync)).toEqual(sync);

    const status = Schema.decodeUnknownSync(SyncStatus)({
      connected: true,
      activeTransport: "usb",
      usbAvailable: true,
      sshAvailable: false,
      deviceName: "My E-Reader",
      syncedCount: 3,
      calibreAvailable: true,
      message: "Connected over USB",
    });
    expect(Schema.encodeSync(SyncStatus)(status)).toEqual(status);

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(DeviceProfile)({
          ...profile,
          sshPort: 70000,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(DeviceProfile)({
          ...profile,
          transport: "bluetooth",
        }),
      ),
    ).toBe(true);
  });

  test("validates literal enums", () => {
    expect(Schema.decodeUnknownSync(ReadingStatus)("reading")).toBe("reading");
    expect(Schema.decodeUnknownSync(TransportPreference)("ssh")).toBe("ssh");
    expect(Schema.decodeUnknownSync(ReaderMode)("koreader")).toBe("koreader");
    expect(
      Either.isLeft(Schema.decodeUnknownEither(ReaderMode)("other")),
    ).toBe(true);
  });

  test("round-trips ReadingProgress, UpdateReadingProgressInput, and EpubManifest", () => {
    const progress = Schema.decodeUnknownSync(ReadingProgress)({
      bookId: 42,
      format: "epub",
      locator: "OEBPS/ch2.xhtml#0.42",
      percent: 37.5,
      updatedAt: "2026-01-05T10:00:00.000Z",
    });
    expect(Schema.encodeSync(ReadingProgress)(progress)).toEqual(progress);

    const bookWithProgress = Schema.decodeUnknownSync(Book)({
      id: 42,
      title: "Dune",
      sortTitle: "dune",
      authors: ["Frank Herbert"],
      series: null,
      seriesIndex: null,
      description: null,
      publisher: null,
      publishedDate: null,
      language: null,
      isbn: null,
      rating: null,
      readingStatus: "reading",
      coverPath: null,
      hasCover: false,
      tags: [],
      collectionIds: [],
      collectionNames: [],
      formats: [],
      syncedToKindle: false,
      kindleRemotePath: null,
      readingProgress: progress,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-05T10:00:00.000Z",
    });
    expect(bookWithProgress.readingProgress).toEqual(progress);
    expect(Schema.encodeSync(Book)(bookWithProgress)).toEqual(bookWithProgress);

    const progressInput = Schema.decodeUnknownSync(UpdateReadingProgressInput)({
      format: "  pdf  ",
      locator: "  14  ",
      percent: 100,
    });
    expect(progressInput).toEqual({
      format: "pdf",
      locator: "14",
      percent: 100,
    });

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(UpdateReadingProgressInput)({
          format: "epub",
          locator: "ch1",
          percent: -0.1,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(UpdateReadingProgressInput)({
          format: "epub",
          locator: "ch1",
          percent: 100.1,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(UpdateReadingProgressInput)({
          format: "epub",
          locator: "ch1",
          percent: Number.NaN,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(UpdateReadingProgressInput)({
          format: "epub",
          locator: "   ",
          percent: 50,
        }),
      ),
    ).toBe(true);

    const spineItem = Schema.decodeUnknownSync(EpubSpineItem)({
      id: "ch1",
      href: "OEBPS/ch1.xhtml",
      mediaType: "application/xhtml+xml",
    });
    const tocItem = Schema.decodeUnknownSync(EpubTocItem)({
      label: "Chapter 1",
      href: "OEBPS/ch1.xhtml",
    });
    const manifest = Schema.decodeUnknownSync(EpubManifest)({
      bookId: 42,
      title: "Dune",
      opfDir: "OEBPS",
      spine: [spineItem],
      toc: [tocItem],
    });
    expect(Schema.encodeSync(EpubManifest)(manifest)).toEqual(manifest);
  });
});

describe("@folio/schema API payloads", () => {
  test("applies defaults on ListBooksQuery and validates bounds", () => {
    const decoded = Schema.decodeUnknownSync(ListBooksQuery)({});
    expect(decoded.sortBy).toBe("updated_at");
    expect(decoded.sortDir).toBe("desc");
    expect(decoded.limit).toBe(500);
    expect(decoded.offset).toBe(0);

    const custom = Schema.decodeUnknownSync(ListBooksQuery)({
      search: "herbert",
      status: "finished",
      syncedOnly: true,
      sortBy: "series",
      sortDir: "asc",
      limit: 25,
      offset: 50,
    });
    expect(custom.search).toBe("herbert");
    expect(custom.sortBy).toBe("series");

    expect(
      Either.isLeft(Schema.decodeUnknownEither(ListBooksQuery)({ limit: 0 })),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(ListBooksQuery)({ limit: 5000 }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(ListBooksQuery)({ offset: -1 }),
      ),
    ).toBe(true);
  });

  test("trims and validates CreateBookInput and UpdateBookInput", () => {
    const created = Schema.decodeUnknownSync(CreateBookInput)({
      title: "  Piranesi  ",
      authors: ["Susanna Clarke"],
    });
    expect(created.title).toBe("Piranesi");
    expect(created.readingStatus).toBe("unread");

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(CreateBookInput)({ title: "   " }),
      ),
    ).toBe(true);

    const updated = Schema.decodeUnknownSync(UpdateBookInput)({
      rating: 5,
      addTags: ["fantasy"],
      removeTags: ["tbr"],
    });
    expect(updated.rating).toBe(5);
    expect(updated.addTags).toEqual(["fantasy"]);
  });

  test("handles Collection, Metadata, Device, Clippings, and Health payloads", () => {
    const col = Schema.decodeUnknownSync(CreateCollectionInput)({
      name: "  Sci-Fi  ",
    });
    expect(col.name).toBe("Sci-Fi");
    expect(col.symbolName).toBe("folder");

    const colUpdate = Schema.decodeUnknownSync(UpdateCollectionInput)({
      symbolName: "sparkles",
    });
    expect(colUpdate.symbolName).toBe("sparkles");

    const colBooks = Schema.decodeUnknownSync(CollectionBooksInput)({
      bookIds: [1, 2, 3],
    });
    expect(colBooks.bookIds).toEqual([1, 2, 3]);

    const metaQuery = Schema.decodeUnknownSync(MetadataSearchQuery)({
      isbn: "9780441172719",
    });
    expect(metaQuery.limit).toBe(6);

    const applyMeta = Schema.decodeUnknownSync(ApplyMetadataInput)({
      title: "Dune",
      coverUrl: "https://example.org/dune.jpg",
    });
    expect(applyMeta.downloadCover).toBe(true);

    const devUpdate = Schema.decodeUnknownSync(UpdateDeviceProfileInput)({
      transport: "usb",
      sshPort: 22,
    });
    expect(devUpdate.transport).toBe("usb");

    const syncInput = Schema.decodeUnknownSync(SyncBookInput)({
      transport: "auto",
      format: "azw3",
    });
    expect(syncInput.format).toBe("azw3");

    const hlQuery = Schema.decodeUnknownSync(ListHighlightsQuery)({});
    expect(hlQuery.limit).toBe(500);

    const clipImport = Schema.decodeUnknownSync(ImportClippingsInput)({
      rawText: "Dune (Frank Herbert)\n- Your Highlight on Location 10\n\nQuote",
    });
    expect(clipImport.source).toBe("text");

    const clipResult = Schema.decodeUnknownSync(ImportClippingsResult)({
      inserted: 1,
      total: 1,
      linked: 1,
    });
    expect(Schema.encodeSync(ImportClippingsResult)(clipResult)).toEqual(
      clipResult,
    );

    const health = Schema.decodeUnknownSync(HealthResponse)({
      ok: true,
      service: "folio-daemon",
      version: "0.1.0",
      dataDir: "/tmp/folio-test",
      bookCount: 12,
      calibreAvailable: false,
    });
    expect(Schema.encodeSync(HealthResponse)(health)).toEqual(health);

    const errResp = Schema.decodeUnknownSync(ErrorResponse)({
      error: "BookNotFoundError",
      message: "Book 99 not found",
    });
    expect(Schema.encodeSync(ErrorResponse)(errResp)).toEqual(errResp);
  });

  test("validates CalibreImportRequest, CalibreImportPreview, and CalibreImportResult", () => {
    const req = Schema.decodeUnknownSync(CalibreImportRequest)({
      calibreDir: "  /Users/example/Calibre Library  ",
    });
    expect(req.calibreDir).toBe("/Users/example/Calibre Library");

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(CalibreImportRequest)({
          calibreDir: "   ",
        }),
      ),
    ).toBe(true);

    const preview = Schema.decodeUnknownSync(CalibreImportPreview)({
      calibreDir: "/Users/example/Calibre Library",
      totalBooks: 12,
      totalFormats: 15,
      duplicateFormats: 3,
      newBooks: 9,
      tagsCount: 8,
      seriesCount: 4,
      sampleTitles: ["Dune", "Foundation"],
    });
    expect(Schema.encodeSync(CalibreImportPreview)(preview)).toEqual(preview);

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(CalibreImportPreview)({
          ...preview,
          duplicateFormats: -1,
        }),
      ),
    ).toBe(true);

    const itemError = Schema.decodeUnknownSync(CalibreImportItemError)({
      title: "Broken Book",
      message: "Format file not found",
    });
    expect(Schema.encodeSync(CalibreImportItemError)(itemError)).toEqual(
      itemError,
    );

    const result = Schema.decodeUnknownSync(CalibreImportResult)({
      imported: 8,
      skippedDuplicates: 3,
      failed: 1,
      errors: [itemError],
    });
    expect(Schema.encodeSync(CalibreImportResult)(result)).toEqual(result);

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(CalibreImportResult)({
          ...result,
          imported: -2,
        }),
      ),
    ).toBe(true);
  });
});

describe("@folio/schema tagged domain errors", () => {
  test("constructs, round-trips, and matches tagged errors in Effect", () => {
    const errors = [
      new BookNotFoundError({ bookId: 42, message: "Book 42 not found" }),
      new CollectionNotFoundError({
        collectionId: 7,
        message: "Collection 7 not found",
      }),
      new HighlightNotFoundError({
        highlightId: 13,
        message: "Highlight 13 not found",
      }),
      new ValidationError({ message: "Title is required", field: "title" }),
      new StorageError({ message: "Failed to write file", path: "/tmp/a.epub" }),
      new CalibreMissingError({
        message: "Install Calibre to convert EPUB to AZW3",
        searchedPaths: ["/opt/homebrew/bin/ebook-convert"],
      }),
      new ConversionError({
        message: "ebook-convert exited with code 1",
        sourceFormat: "epub",
        targetFormat: "azw3",
      }),
      new MetadataFetchError({
        message: "Request timed out",
        provider: "openlibrary",
      }),
      new KindleTransportError({
        message: "USB volume not mounted",
        transport: "usb",
      }),
      new DatabaseError({
        message: "SQLITE_BUSY",
        operation: "createBook",
      }),
    ];

    for (const err of errors) {
      const encoded = Schema.encodeSync(FolioError)(err);
      const decoded = Schema.decodeUnknownSync(FolioError)(encoded);
      expect(decoded._tag).toBe(err._tag);
      expect(decoded.message).toBe(err.message);
    }

    const handled = Effect.runSync(
      Effect.fail(
        new BookNotFoundError({ bookId: 99, message: "Missing book" }),
      ).pipe(
        Effect.catchTag("BookNotFoundError", (e) =>
          Effect.succeed(`handled:${e.bookId}`),
        ),
      ),
    );
    expect(handled).toBe("handled:99");
  });
});

describe("@folio/schema MCP tool contracts", () => {
  test("validates MCP input payloads and defaults", () => {
    expect(Schema.decodeUnknownSync(McpEmptyInput)({})).toEqual({});
    expect(Schema.decodeUnknownSync(McpGetBookInput)({ bookId: 5 })).toEqual({
      bookId: 5,
    });
    expect(
      Either.isLeft(Schema.decodeUnknownEither(McpGetBookInput)({ bookId: 0 })),
    ).toBe(true);

    const update = Schema.decodeUnknownSync(McpUpdateBookInput)({
      bookId: 2,
      title: "  Dune Messiah  ",
      readingStatus: "reading",
      addTags: ["sci-fi"],
    });
    expect(update.title).toBe("Dune Messiah");
    expect(update.readingStatus).toBe("reading");

    const manage = Schema.decodeUnknownSync(McpManageCollectionInput)({
      action: "create",
      name: "  Favorites  ",
      symbolName: "star",
    });
    expect(manage.name).toBe("Favorites");

    const syncDefault = Schema.decodeUnknownSync(McpSyncBookInput)({
      bookId: 4,
    });
    expect(syncDefault.action).toBe("sync");

    const unsync = Schema.decodeUnknownSync(McpSyncBookInput)({
      bookId: 4,
      action: "unsync",
    });
    expect(unsync.action).toBe("unsync");

    const importBook = Schema.decodeUnknownSync(McpImportBookInput)({
      filePath: "  /tmp/dune.epub  ",
      tags: ["sci-fi"],
      collectionIds: [1, 2],
    });
    expect(importBook.filePath).toBe("/tmp/dune.epub");
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpImportBookInput)({
          filePath: "   ",
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpImportBookInput)({
          filePath: "/tmp/dune.epub",
          collectionIds: [0],
        }),
      ),
    ).toBe(true);

    const importFolderDefault = Schema.decodeUnknownSync(McpImportFolderInput)({
      dirPath: "  /tmp/ebooks  ",
    });
    expect(importFolderDefault).toEqual({
      dirPath: "/tmp/ebooks",
      recursive: false,
      dryRun: false,
    });

    const importFolderFull = Schema.decodeUnknownSync(McpImportFolderInput)({
      dirPath: "/tmp/ebooks",
      recursive: true,
      dryRun: true,
      tags: ["inbox"],
      collectionIds: [3],
    });
    expect(importFolderFull.recursive).toBe(true);
    expect(importFolderFull.dryRun).toBe(true);

    const folderOutcome = Schema.decodeUnknownSync(ImportFolderFileOutcome)({
      filePath: "/tmp/ebooks/dune.epub",
      format: "epub",
      status: "imported",
      bookId: 7,
      title: "Dune",
    });
    const folderResult = Schema.decodeUnknownSync(ImportFolderResult)({
      dirPath: "/tmp/ebooks",
      dryRun: false,
      scanned: 1,
      imported: 1,
      skippedDuplicates: 0,
      failed: 0,
      files: [folderOutcome],
    });
    expect(Schema.encodeSync(ImportFolderResult)(folderResult)).toEqual(
      folderResult,
    );

    expect(
      Schema.decodeUnknownSync(McpDeleteBookInput)({ bookId: 9 }),
    ).toEqual({ bookId: 9 });
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpDeleteBookInput)({ bookId: -1 }),
      ),
    ).toBe(true);

    const applyMeta = Schema.decodeUnknownSync(McpApplyMetadataInput)({
      bookId: 5,
      title: "  Hyperion  ",
      coverUrl: "https://example.org/hyperion.jpg",
    });
    expect(applyMeta.bookId).toBe(5);
    expect(applyMeta.title).toBe("Hyperion");
    expect(applyMeta.downloadCover).toBe(true);

    expect(
      Schema.decodeUnknownSync(McpDeleteHighlightInput)({ highlightId: 11 }),
    ).toEqual({ highlightId: 11 });
    expect(
      Schema.decodeUnknownSync(McpDeleteHighlightOutput)({
        deleted: true,
        highlightId: 11,
      }),
    ).toEqual({ deleted: true, highlightId: 11 });
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpDeleteHighlightOutput)({
          deleted: false,
          highlightId: 11,
        }),
      ),
    ).toBe(true);

    const progress = Schema.decodeUnknownSync(McpUpdateReadingProgressInput)({
      bookId: 8,
      format: "  epub  ",
      locator: "  OEBPS/ch1.xhtml#0.5  ",
      percent: 45,
    });
    expect(progress).toEqual({
      bookId: 8,
      format: "epub",
      locator: "OEBPS/ch1.xhtml#0.5",
      percent: 45,
    });
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpUpdateReadingProgressInput)({
          bookId: 0,
          format: "epub",
          locator: "ch1",
          percent: 10,
        }),
      ),
    ).toBe(true);

    expect(
      Schema.decodeUnknownSync(McpGetBookTocInput)({ bookId: 3 }),
    ).toEqual({ bookId: 3 });
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpGetBookTocInput)({ bookId: 0 }),
      ),
    ).toBe(true);

    const tocOut = Schema.decodeUnknownSync(McpGetBookTocOutput)({
      bookId: 3,
      title: "Dune",
      opfDir: "OEBPS",
      spine: [
        {
          id: "ch1",
          href: "OEBPS/ch1.xhtml",
          mediaType: "application/xhtml+xml",
        },
      ],
      toc: [{ label: "Chapter 1", href: "OEBPS/ch1.xhtml#start" }],
      totalChapters: 1,
    });
    expect(Schema.encodeSync(McpGetBookTocOutput)(tocOut)).toEqual(tocOut);

    const readDefault = Schema.decodeUnknownSync(McpReadBookChapterInput)({
      bookId: 3,
    });
    expect(readDefault).toEqual({
      bookId: 3,
      offset: 0,
      maxChars: 12000,
    });

    const readByHref = Schema.decodeUnknownSync(McpReadBookChapterInput)({
      bookId: 3,
      href: "  OEBPS/ch1.xhtml#intro  ",
      offset: 500,
      maxChars: 50000,
    });
    expect(readByHref).toEqual({
      bookId: 3,
      href: "OEBPS/ch1.xhtml#intro",
      offset: 500,
      maxChars: 50000,
    });

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpReadBookChapterInput)({
          bookId: 3,
          maxChars: 499,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpReadBookChapterInput)({
          bookId: 3,
          maxChars: 50001,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpReadBookChapterInput)({
          bookId: 3,
          offset: -1,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpReadBookChapterInput)({
          bookId: 3,
          chapterIndex: -1,
        }),
      ),
    ).toBe(true);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpReadBookChapterInput)({
          bookId: 3,
          href: "   ",
        }),
      ),
    ).toBe(true);

    const chapterOut = Schema.decodeUnknownSync(McpReadBookChapterOutput)({
      bookId: 3,
      chapterIndex: 0,
      totalChapters: 2,
      href: "OEBPS/ch1.xhtml",
      title: "Chapter 1",
      text: "In the beginning...",
      offset: 0,
      totalChars: 2000,
      truncated: true,
      nextOffset: 500,
    });
    expect(Schema.encodeSync(McpReadBookChapterOutput)(chapterOut)).toEqual(
      chapterOut,
    );

    const chapterOutNullTitle = Schema.decodeUnknownSync(
      McpReadBookChapterOutput,
    )({
      bookId: 3,
      chapterIndex: 1,
      totalChapters: 2,
      href: "OEBPS/ch2.xhtml",
      title: null,
      text: "The end.",
      offset: 0,
      totalChars: 8,
      truncated: false,
      nextOffset: null,
    });
    expect(chapterOutNullTitle.title).toBeNull();
    expect(chapterOutNullTitle.nextOffset).toBeNull();
  });

  test("validates LibraryAuditReport and McpBatchUpdateBooks schemas", () => {
    const summary = Schema.decodeUnknownSync(AuditBookSummary)({
      id: 1,
      title: "Dune",
      authors: ["Frank Herbert"],
      readingStatus: "reading",
    });
    expect(Schema.encodeSync(AuditBookSummary)(summary)).toEqual(summary);

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(AuditBookSummary)({
          id: 0,
          title: "Dune",
          authors: [],
          readingStatus: "reading",
        }),
      ),
    ).toBe(true);

    const report = Schema.decodeUnknownSync(LibraryAuditReport)({
      totalBooks: 3,
      totalHighlights: 2,
      missingCover: [summary],
      missingDescription: [summary],
      missingIsbn: [],
      missingTags: [summary],
      unsyncedReadingBooks: [summary],
      unlinkedHighlightsCount: 1,
      unlinkedHighlightIds: [7],
    });
    expect(Schema.encodeSync(LibraryAuditReport)(report)).toEqual(report);

    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(LibraryAuditReport)({
          ...report,
          unlinkedHighlightIds: [0],
        }),
      ),
    ).toBe(true);

    const batchInput = Schema.decodeUnknownSync(McpBatchUpdateBooksInput)({
      bookIds: [1, 2, 3],
      readingStatus: "finished",
      addTags: ["reviewed"],
      collectionIds: [4],
    });
    expect(batchInput.bookIds).toEqual([1, 2, 3]);
    expect(batchInput.readingStatus).toBe("finished");
    expect(batchInput.addTags).toEqual(["reviewed"]);

    // Reject empty bookIds
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpBatchUpdateBooksInput)({
          bookIds: [],
          readingStatus: "finished",
        }),
      ),
    ).toBe(true);

    // Accept exactly 100 bookIds
    const hundredIds = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(
      Schema.decodeUnknownSync(McpBatchUpdateBooksInput)({
        bookIds: hundredIds,
        addTags: ["bulk"],
      }).bookIds,
    ).toHaveLength(100);

    // Reject 101 bookIds
    const hundredOneIds = Array.from({ length: 101 }, (_, i) => i + 1);
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpBatchUpdateBooksInput)({
          bookIds: hundredOneIds,
          addTags: ["bulk"],
        }),
      ),
    ).toBe(true);

    // Reject non-positive bookId
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(McpBatchUpdateBooksInput)({
          bookIds: [1, 0],
          addTags: ["bulk"],
        }),
      ),
    ).toBe(true);

    const batchErr = Schema.decodeUnknownSync(BatchUpdateBookError)({
      bookId: 99,
      error: "BookNotFoundError",
      message: "Book 99 not found",
    });
    expect(Schema.encodeSync(BatchUpdateBookError)(batchErr)).toEqual(batchErr);

    const batchOut = Schema.decodeUnknownSync(McpBatchUpdateBooksOutput)({
      updated: 0,
      failed: 1,
      books: [],
      errors: [batchErr],
    });
    expect(Schema.encodeSync(McpBatchUpdateBooksOutput)(batchOut)).toEqual(
      batchOut,
    );
  });

  test("generates JSON Schema objects for all MCP tool inputs and outputs", () => {
    const schemas: ReadonlyArray<Schema.Schema.Any> = [
      McpEmptyInput,
      ListBooksQuery,
      McpGetBookInput,
      McpUpdateBookInput,
      McpDeleteBookInput,
      McpImportBookInput,
      McpImportFolderInput,
      McpApplyMetadataInput,
      McpManageCollectionInput,
      MetadataSearchQuery,
      ListHighlightsQuery,
      McpSyncBookInput,
      CreateBookInput,
      CalibreImportRequest,
      ImportClippingsInput,
      McpDeleteHighlightInput,
      UpdateDeviceProfileInput,
      McpUpdateReadingProgressInput,
      McpBatchUpdateBooksInput,
      McpGetBookTocInput,
      McpReadBookChapterInput,
      LibraryFacets,
      LibraryAuditReport,
      McpBatchUpdateBooksOutput,
      McpListBooksOutput,
      Book,
      ImportBookResponse,
      ImportFolderResult,
      CalibreImportPreview,
      CalibreImportResult,
      ImportClippingsResult,
      McpDeleteHighlightOutput,
      DeviceProfile,
      ReadingProgress,
      McpListCollectionsOutput,
      Collection,
      McpSearchMetadataOutput,
      McpListHighlightsOutput,
      SyncStatus,
      McpGetBookTocOutput,
      McpReadBookChapterOutput,
    ];

    for (const schema of schemas) {
      const jsonSchema = JSONSchema.make(schema);
      expect(jsonSchema).toHaveProperty("type", "object");
    }
  });
});
