import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Context, Effect, Layer } from "effect";
import {
  DatabaseError,
  ValidationError,
  type ApplyMetadataInput,
  type Book,
  type BookFormat,
  type BookNotFoundError,
  type CalibreImportPreview,
  type CalibreImportResult,
  type CalibreMissingError,
  type Collection,
  type CollectionNotFoundError,
  type ConversionError,
  type CreateBookInput,
  type CreateCollectionInputEncoded,
  type DeviceProfile,
  type EpubManifest,
  type HealthResponse,
  type Highlight,
  type HighlightNotFoundError,
  type ImportBookResponse,
  type ImportClippingsInput,
  type ImportClippingsResult,
  type KindleTransportError,
  type LibraryFacets,
  type ListBooksQuery,
  type ListHighlightsQuery,
  type MetadataCandidate,
  type MetadataFetchError,
  type MetadataSearchQuery,
  type ReadingProgress,
  type StorageError,
  type SyncBookInput,
  type SyncStatus,
  type UpdateBookInput,
  type UpdateCollectionInput,
  type UpdateDeviceProfileInput,
  type UpdateReadingProgressInput,
} from "@folio/schema";
import { CalibreConverter } from "./calibre-converter";
import { CalibreImporter } from "./calibre-importer";
import { matchClippingToBookId, parseMyClippings } from "./clippings";
import { DEFAULT_DEVICE_PROFILE } from "./config";
import { LibraryRepo } from "./db";
import { EpubExtractor, type EpubResourceData } from "./epub";
import {
  FileStorage,
  normalizeFormatExtension,
  slugifyFilename,
  type BookFormatFileData,
  type CoverData,
} from "./file-storage";
import { KindleTransport } from "./kindle-transport";
import { MetadataFetcher } from "./metadata-fetch";

export interface LibraryServiceConfig {
  readonly dataDir: string;
  readonly version: string;
  readonly defaultDeviceProfile?: DeviceProfile;
}

export type ImportBookServiceInput =
  | {
      readonly kind: "filePath";
      readonly filePath: string;
      readonly collectionIds?: ReadonlyArray<number>;
      readonly tags?: ReadonlyArray<string>;
    }
  | {
      readonly kind: "bytes";
      readonly fileName: string;
      readonly bytes: Uint8Array;
      readonly collectionIds?: ReadonlyArray<number>;
      readonly tags?: ReadonlyArray<string>;
    };

export interface LibraryServiceShape {
  readonly listBooks: (
    query?: Partial<ListBooksQuery>,
  ) => Effect.Effect<ReadonlyArray<Book>, DatabaseError>;
  readonly getBook: (
    id: number,
  ) => Effect.Effect<Book, BookNotFoundError | DatabaseError>;
  readonly createBook: (
    input: CreateBookInput,
  ) => Effect.Effect<Book, DatabaseError>;
  readonly updateBook: (
    id: number,
    input: UpdateBookInput,
  ) => Effect.Effect<Book, BookNotFoundError | DatabaseError>;
  readonly deleteBook: (
    id: number,
  ) => Effect.Effect<Book, BookNotFoundError | StorageError | DatabaseError>;
  readonly importBook: (
    input: ImportBookServiceInput,
  ) => Effect.Effect<
    ImportBookResponse,
    ValidationError | StorageError | DatabaseError
  >;
  readonly previewCalibreImport: (
    calibreDir: string,
  ) => Effect.Effect<
    CalibreImportPreview,
    ValidationError | StorageError | DatabaseError
  >;
  readonly importCalibreLibrary: (
    calibreDir: string,
  ) => Effect.Effect<
    CalibreImportResult,
    ValidationError | StorageError | DatabaseError
  >;
  readonly getBookCover: (
    id: number,
  ) => Effect.Effect<
    CoverData | null,
    BookNotFoundError | StorageError | DatabaseError
  >;
  readonly searchMetadata: (
    query: MetadataSearchQuery,
  ) => Effect.Effect<ReadonlyArray<MetadataCandidate>, MetadataFetchError>;
  readonly applyMetadata: (
    bookId: number,
    input: ApplyMetadataInput,
  ) => Effect.Effect<
    Book,
    BookNotFoundError | MetadataFetchError | StorageError | DatabaseError
  >;
  readonly listCollections: () => Effect.Effect<
    ReadonlyArray<Collection>,
    DatabaseError
  >;
  readonly getCollection: (
    id: number,
  ) => Effect.Effect<Collection, CollectionNotFoundError | DatabaseError>;
  readonly createCollection: (
    input: CreateCollectionInputEncoded,
  ) => Effect.Effect<Collection, ValidationError | DatabaseError>;
  readonly updateCollection: (
    id: number,
    input: UpdateCollectionInput,
  ) => Effect.Effect<
    Collection,
    CollectionNotFoundError | ValidationError | DatabaseError
  >;
  readonly deleteCollection: (
    id: number,
  ) => Effect.Effect<Collection, CollectionNotFoundError | DatabaseError>;
  readonly addBooksToCollection: (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ) => Effect.Effect<
    Collection,
    CollectionNotFoundError | BookNotFoundError | DatabaseError
  >;
  readonly removeBooksFromCollection: (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ) => Effect.Effect<Collection, CollectionNotFoundError | DatabaseError>;
  readonly setCollectionBooks: (
    collectionId: number,
    bookIds: ReadonlyArray<number>,
  ) => Effect.Effect<
    Collection,
    CollectionNotFoundError | BookNotFoundError | DatabaseError
  >;
  readonly getFacets: () => Effect.Effect<LibraryFacets, DatabaseError>;
  readonly getHealth: () => Effect.Effect<HealthResponse, DatabaseError>;
  readonly getDeviceProfile: () => Effect.Effect<DeviceProfile, DatabaseError>;
  readonly updateDeviceProfile: (
    input: UpdateDeviceProfileInput,
  ) => Effect.Effect<DeviceProfile, ValidationError | DatabaseError>;
  readonly getDeviceStatus: () => Effect.Effect<SyncStatus, DatabaseError>;
  readonly syncBookToKindle: (
    bookId: number,
    options?: SyncBookInput,
  ) => Effect.Effect<
    Book,
    | BookNotFoundError
    | ValidationError
    | StorageError
    | CalibreMissingError
    | ConversionError
    | KindleTransportError
    | DatabaseError
  >;
  readonly unsyncBookFromKindle: (
    bookId: number,
  ) => Effect.Effect<
    Book,
    BookNotFoundError | KindleTransportError | DatabaseError
  >;
  readonly importClippings: (
    input: ImportClippingsInput,
  ) => Effect.Effect<
    ImportClippingsResult,
    ValidationError | KindleTransportError | DatabaseError
  >;
  readonly listHighlights: (
    query?: Partial<ListHighlightsQuery>,
  ) => Effect.Effect<ReadonlyArray<Highlight>, DatabaseError>;
  readonly deleteHighlight: (
    id: number,
  ) => Effect.Effect<Highlight, HighlightNotFoundError | DatabaseError>;
  readonly getReadingProgress: (
    bookId: number,
  ) => Effect.Effect<ReadingProgress | null, BookNotFoundError | DatabaseError>;
  readonly updateReadingProgress: (
    bookId: number,
    input: UpdateReadingProgressInput,
  ) => Effect.Effect<ReadingProgress, BookNotFoundError | DatabaseError>;
  readonly getBookFormatFile: (
    bookId: number,
    format: string,
  ) => Effect.Effect<
    BookFormatFileData | null,
    BookNotFoundError | StorageError | DatabaseError
  >;
  readonly getEpubManifest: (
    bookId: number,
  ) => Effect.Effect<
    EpubManifest | null,
    BookNotFoundError | StorageError | ValidationError | DatabaseError
  >;
  readonly getEpubResource: (
    bookId: number,
    resourcePath: string,
  ) => Effect.Effect<
    EpubResourceData | null,
    BookNotFoundError | StorageError | ValidationError | DatabaseError
  >;
}

export class LibraryService extends Context.Tag(
  "@folio/daemon/LibraryService",
)<LibraryService, LibraryServiceShape>() {}

const STOCK_KINDLE_FORMATS = ["azw3", "kfx", "mobi", "pdf"] as const;
const KOREADER_FORMATS = ["epub", "azw3", "kfx", "mobi", "pdf"] as const;

function findFormatByPriority(
  formats: ReadonlyArray<BookFormat>,
  priority: ReadonlyArray<string>,
): BookFormat | undefined {
  for (const ext of priority) {
    const match = formats.find((f) => f.format.toLowerCase() === ext);
    if (match !== undefined) {
      return match;
    }
  }
  return undefined;
}

export function makeLibraryServiceLayer(
  config: LibraryServiceConfig,
): Layer.Layer<
  LibraryService,
  never,
  LibraryRepo
    | FileStorage
    | EpubExtractor
    | MetadataFetcher
    | CalibreConverter
    | CalibreImporter
    | KindleTransport
> {
  return Layer.effect(
    LibraryService,
    Effect.gen(function* () {
      const repo = yield* LibraryRepo;
      const storage = yield* FileStorage;
      const epubExtractor = yield* EpubExtractor;
      const metadataFetcher = yield* MetadataFetcher;
      const calibreConverter = yield* CalibreConverter;
      const calibreImporter = yield* CalibreImporter;
      const kindleTransport = yield* KindleTransport;
      const fallbackProfile =
        config.defaultDeviceProfile ?? DEFAULT_DEVICE_PROFILE;

      const deleteBook = (
        id: number,
      ): Effect.Effect<Book, BookNotFoundError | StorageError | DatabaseError> =>
        Effect.gen(function* () {
          const deleted = yield* repo.deleteBook(id);
          yield* storage.deleteBookFiles(deleted.id, deleted.coverPath);
          return deleted;
        });

      const getBookCover = (
        id: number,
      ): Effect.Effect<
        CoverData | null,
        BookNotFoundError | StorageError | DatabaseError
      > =>
        Effect.gen(function* () {
          const book = yield* repo.getBook(id);
          if (book.coverPath === null) {
            return null;
          }
          return yield* storage.readCover(book.coverPath);
        });

      const getBookFormatFile = (
        bookId: number,
        format: string,
      ): Effect.Effect<
        BookFormatFileData | null,
        BookNotFoundError | StorageError | DatabaseError
      > =>
        Effect.gen(function* () {
          const book = yield* repo.getBook(bookId);
          const normalized = format.trim().toLowerCase();
          const matched = book.formats.find(
            (f) => f.format.toLowerCase() === normalized,
          );
          if (matched === undefined) {
            return null;
          }
          return yield* storage.readBookFormat(matched.filePath);
        });

      const getEpubManifest = (
        bookId: number,
      ): Effect.Effect<
        EpubManifest | null,
        BookNotFoundError | StorageError | ValidationError | DatabaseError
      > =>
        Effect.gen(function* () {
          const book = yield* repo.getBook(bookId);
          const epubFormat = book.formats.find(
            (f) => f.format.toLowerCase() === "epub",
          );
          if (epubFormat === undefined) {
            return null;
          }
          const confined = yield* storage.readBookFormat(epubFormat.filePath);
          if (confined === null) {
            return null;
          }
          return yield* epubExtractor.extractManifestFromBytes(
            confined.bytes,
            book.id,
          );
        });

      const getEpubResource = (
        bookId: number,
        resourcePath: string,
      ): Effect.Effect<
        EpubResourceData | null,
        BookNotFoundError | StorageError | ValidationError | DatabaseError
      > =>
        Effect.gen(function* () {
          const book = yield* repo.getBook(bookId);
          const epubFormat = book.formats.find(
            (f) => f.format.toLowerCase() === "epub",
          );
          if (epubFormat === undefined) {
            return null;
          }
          const confined = yield* storage.readBookFormat(epubFormat.filePath);
          if (confined === null) {
            return null;
          }
          return yield* epubExtractor.readResourceFromBytes(
            confined.bytes,
            resourcePath,
          );
        });

      const searchMetadata = (
        query: MetadataSearchQuery,
      ): Effect.Effect<ReadonlyArray<MetadataCandidate>, MetadataFetchError> =>
        metadataFetcher.searchOnlineMetadata(query);

      const applyMetadata = (
        bookId: number,
        input: ApplyMetadataInput,
      ): Effect.Effect<
        Book,
        BookNotFoundError | MetadataFetchError | StorageError | DatabaseError
      > =>
        Effect.gen(function* () {
          const existing = yield* repo.getBook(bookId);

          const trimmedCoverUrl = input.coverUrl?.trim();
          const shouldDownloadCover =
            input.downloadCover &&
            trimmedCoverUrl !== undefined &&
            trimmedCoverUrl.length > 0;

          let newCoverPath: string | undefined;
          if (shouldDownloadCover) {
            const downloaded =
              yield* metadataFetcher.downloadCover(trimmedCoverUrl);
            newCoverPath = yield* storage.storeCover({
              bookId,
              bytes: downloaded.bytes,
              extension: downloaded.ext,
            });
          }

          const updatePayload: UpdateBookInput = {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.authors !== undefined ? { authors: input.authors } : {}),
            ...(input.series !== undefined ? { series: input.series } : {}),
            ...(input.seriesIndex !== undefined
              ? { seriesIndex: input.seriesIndex }
              : {}),
            ...(input.description !== undefined
              ? { description: input.description }
              : {}),
            ...(input.publisher !== undefined
              ? { publisher: input.publisher }
              : {}),
            ...(input.publishedDate !== undefined
              ? { publishedDate: input.publishedDate }
              : {}),
            ...(input.language !== undefined
              ? { language: input.language }
              : {}),
            ...(input.isbn !== undefined ? { isbn: input.isbn } : {}),
            ...(input.tags !== undefined ? { tags: input.tags } : {}),
            ...(newCoverPath !== undefined ? { coverPath: newCoverPath } : {}),
          };

          const isDistinctNewCover =
            newCoverPath !== undefined &&
            (existing.coverPath === null ||
              path.resolve(existing.coverPath) !== path.resolve(newCoverPath));

          const updated = yield* repo.updateBook(bookId, updatePayload).pipe(
            Effect.onError(() =>
              isDistinctNewCover && newCoverPath !== undefined
                ? storage.deleteCover(newCoverPath).pipe(Effect.ignore)
                : Effect.void,
            ),
          );

          if (isDistinctNewCover && existing.coverPath !== null) {
            yield* storage.deleteCover(existing.coverPath).pipe(Effect.ignore);
          }

          return updated;
        });

      const importBook = (
        input: ImportBookServiceInput,
      ): Effect.Effect<
        ImportBookResponse,
        ValidationError | StorageError | DatabaseError
      > =>
        Effect.gen(function* () {
          let bytes: Uint8Array;
          let fileName: string;

          if (input.kind === "filePath") {
            bytes = yield* storage.readFile(input.filePath);
            fileName = path.basename(input.filePath);
          } else {
            bytes = input.bytes;
            const baseName = path.basename(input.fileName.trim());
            fileName = baseName.length > 0 ? baseName : "upload.epub";
          }

          if (bytes.byteLength === 0) {
            return yield* Effect.fail(
              new ValidationError({
                message: "Imported file is empty",
                field: input.kind === "filePath" ? "filePath" : "file",
              }),
            );
          }

          const sha256 = storage.hashBytes(bytes);
          const existingFormat = yield* repo.findFormatBySha256(sha256);
          if (existingFormat !== null) {
            const existingBook = yield* repo
              .getBook(existingFormat.bookId)
              .pipe(
                Effect.catchTag("BookNotFoundError", () =>
                  Effect.succeed(null),
                ),
              );
            if (existingBook !== null) {
              return { book: existingBook, deduplicated: true };
            }
          }

          const extracted = yield* epubExtractor.extractFromBytes(
            bytes,
            fileName,
          );
          const mergedTags = Array.from(
            new Set(
              [...extracted.tags, ...(input.tags ?? [])]
                .map((t) => t.trim())
                .filter((t) => t.length > 0),
            ),
          );
          const formatExt = normalizeFormatExtension(path.extname(fileName));

          const created = yield* repo.createBook({
            title: extracted.title,
            authors: [...extracted.authors],
            readingStatus: "unread",
            ...(extracted.series !== undefined
              ? { series: extracted.series }
              : {}),
            ...(extracted.seriesIndex !== undefined
              ? { seriesIndex: extracted.seriesIndex }
              : {}),
            ...(extracted.description !== undefined
              ? { description: extracted.description }
              : {}),
            ...(extracted.publisher !== undefined
              ? { publisher: extracted.publisher }
              : {}),
            ...(extracted.publishedDate !== undefined
              ? { publishedDate: extracted.publishedDate }
              : {}),
            ...(extracted.language !== undefined
              ? { language: extracted.language }
              : {}),
            ...(extracted.isbn !== undefined ? { isbn: extracted.isbn } : {}),
            ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
            ...(input.collectionIds !== undefined
              ? { collectionIds: [...input.collectionIds] }
              : {}),
          });

          let savedCoverPath: string | null = null;
          const persistFilesAndFormat = Effect.gen(function* () {
            const storedFormat = yield* storage.storeBookFormat({
              bookId: created.id,
              title: created.title,
              extension: formatExt,
              bytes,
              sha256,
            });

            if (
              extracted.coverBytes !== undefined &&
              extracted.coverBytes.byteLength > 0
            ) {
              savedCoverPath = yield* storage.storeCover({
                bookId: created.id,
                bytes: extracted.coverBytes,
                extension: extracted.coverExt ?? ".jpg",
              });
            }

            yield* repo.upsertFormat({
              bookId: created.id,
              format: formatExt,
              filePath: storedFormat.filePath,
              sizeBytes: storedFormat.sizeBytes,
              sha256: storedFormat.sha256,
            });

            if (savedCoverPath !== null) {
              yield* repo
                .updateBook(created.id, { coverPath: savedCoverPath })
                .pipe(
                  Effect.catchTag("BookNotFoundError", (err) =>
                    Effect.fail(
                      new DatabaseError({
                        message: `Book ${err.bookId} disappeared during import`,
                        operation: "importBook.updateCoverPath",
                      }),
                    ),
                  ),
                );
            }

            return yield* repo.getBook(created.id).pipe(
              Effect.catchTag("BookNotFoundError", (err) =>
                Effect.fail(
                  new DatabaseError({
                    message: `Book ${err.bookId} could not be reloaded after import`,
                    operation: "importBook.reload",
                  }),
                ),
              ),
            );
          }).pipe(
            Effect.onError(() =>
              Effect.all([
                storage
                  .deleteBookFiles(created.id, savedCoverPath)
                  .pipe(Effect.ignore),
                repo.deleteBook(created.id).pipe(Effect.ignore),
              ]).pipe(Effect.asVoid),
            ),
          );

          const hydrated = yield* persistFilesAndFormat;
          return { book: hydrated, deduplicated: false };
        });

      const getDeviceProfile = (): Effect.Effect<DeviceProfile, DatabaseError> =>
        repo
          .getDeviceProfile()
          .pipe(Effect.map((saved) => saved ?? fallbackProfile));

      const updateDeviceProfile = (
        input: UpdateDeviceProfileInput,
      ): Effect.Effect<DeviceProfile, ValidationError | DatabaseError> =>
        Effect.gen(function* () {
          const current = yield* getDeviceProfile();
          const sshHost =
            input.sshHost !== undefined
              ? input.sshHost === null
                ? null
                : input.sshHost.trim() || null
              : current.sshHost;
          const sshKeyPath =
            input.sshKeyPath !== undefined
              ? input.sshKeyPath === null
                ? null
                : input.sshKeyPath.trim() || null
              : current.sshKeyPath;

          const merged: DeviceProfile = {
            name: input.name !== undefined ? input.name : current.name,
            transport:
              input.transport !== undefined
                ? input.transport
                : current.transport,
            readerMode:
              input.readerMode !== undefined
                ? input.readerMode
                : current.readerMode,
            usbMount:
              input.usbMount !== undefined
                ? input.usbMount.trim()
                : current.usbMount,
            sshHost,
            sshPort:
              input.sshPort !== undefined ? input.sshPort : current.sshPort,
            sshUser:
              input.sshUser !== undefined ? input.sshUser : current.sshUser,
            sshKeyPath,
            remoteRoot:
              input.remoteRoot !== undefined
                ? input.remoteRoot
                : current.remoteRoot,
          };

          return yield* repo.upsertDeviceProfile(merged);
        });

      const getDeviceStatus = (): Effect.Effect<SyncStatus, DatabaseError> =>
        Effect.gen(function* () {
          const profile = yield* getDeviceProfile();
          const [probeStatus, syncedCount, calibreAvailable] = yield* Effect.all(
            [
              kindleTransport.probe(profile),
              repo.countSyncedBooks(),
              calibreConverter.isAvailable(),
            ],
          );

          return {
            ...probeStatus,
            deviceName: profile.name,
            syncedCount,
            calibreAvailable,
          };
        });

      const convertEpubToAzw3 = (
        book: Book,
        epubFormat: BookFormat,
      ): Effect.Effect<
        BookFormat,
        StorageError | CalibreMissingError | ConversionError | DatabaseError
      > => {
        const tempOutputPath = path.join(
          os.tmpdir(),
          `folio-convert-${book.id}-${Date.now()}-${Math.random().toString(16).slice(2)}.azw3`,
        );

        return Effect.gen(function* () {
          yield* calibreConverter.convert(epubFormat.filePath, tempOutputPath);
          const bytes = yield* storage.readFile(tempOutputPath);
          const stored = yield* storage.storeBookFormat({
            bookId: book.id,
            title: book.title,
            extension: "azw3",
            bytes,
          });
          return yield* repo.upsertFormat({
            bookId: book.id,
            format: "azw3",
            filePath: stored.filePath,
            sizeBytes: stored.sizeBytes,
            sha256: stored.sha256,
          });
        }).pipe(
          Effect.ensuring(
            Effect.promise(() =>
              fs.rm(tempOutputPath, { force: true }).catch(() => undefined),
            ),
          ),
        );
      };

      const syncBookToKindle = (
        bookId: number,
        options?: SyncBookInput,
      ): Effect.Effect<
        Book,
        | BookNotFoundError
        | ValidationError
        | StorageError
        | CalibreMissingError
        | ConversionError
        | KindleTransportError
        | DatabaseError
      > =>
        Effect.gen(function* () {
          const book = yield* repo.getBook(bookId);
          if (book.formats.length === 0) {
            return yield* Effect.fail(
              new ValidationError({
                message: `Book ${bookId} has no ebook files to sync`,
                field: "formats",
              }),
            );
          }

          const baseProfile = yield* getDeviceProfile();
          const effectiveProfile: DeviceProfile =
            options?.transport !== undefined
              ? { ...baseProfile, transport: options.transport }
              : baseProfile;

          let selectedFormat: BookFormat | undefined;

          if (options?.format !== undefined) {
            const requestedExt = options.format.trim().toLowerCase();
            selectedFormat = book.formats.find(
              (f) => f.format.toLowerCase() === requestedExt,
            );
            if (selectedFormat === undefined) {
              return yield* Effect.fail(
                new ValidationError({
                  message: `Book ${bookId} does not have a "${requestedExt}" format`,
                  field: "format",
                }),
              );
            }
          } else if (effectiveProfile.readerMode === "stock") {
            selectedFormat = findFormatByPriority(
              book.formats,
              STOCK_KINDLE_FORMATS,
            );
            if (selectedFormat === undefined) {
              const epubFormat = book.formats.find(
                (f) => f.format.toLowerCase() === "epub",
              );
              if (epubFormat !== undefined) {
                selectedFormat = yield* convertEpubToAzw3(book, epubFormat);
              } else {
                return yield* Effect.fail(
                  new ValidationError({
                    message: `Book ${bookId} has no Kindle-compatible format (azw3, kfx, mobi, pdf, or epub)`,
                    field: "formats",
                  }),
                );
              }
            }
          } else {
            selectedFormat =
              findFormatByPriority(book.formats, KOREADER_FORMATS) ??
              book.formats[0];
          }

          if (selectedFormat === undefined) {
            return yield* Effect.fail(
              new ValidationError({
                message: `Book ${bookId} has no syncable format`,
                field: "formats",
              }),
            );
          }

          const remoteFileName = `${slugifyFilename(book.title)}.${selectedFormat.format.toLowerCase()}`;
          const uploadResult = yield* kindleTransport.uploadFile(
            effectiveProfile,
            selectedFormat.filePath,
            remoteFileName,
          );

          yield* repo.markBookSynced({
            bookId: book.id,
            deviceName: effectiveProfile.name,
            remotePath: uploadResult.remotePath,
            format: selectedFormat.format,
          });

          return yield* repo.getBook(book.id);
        });

      const unsyncBookFromKindle = (
        bookId: number,
      ): Effect.Effect<
        Book,
        BookNotFoundError | KindleTransportError | DatabaseError
      > =>
        Effect.gen(function* () {
          const book = yield* repo.getBook(bookId);
          if (book.syncedToKindle && book.kindleRemotePath !== null) {
            const profile = yield* getDeviceProfile();
            yield* kindleTransport.deleteFile(profile, book.kindleRemotePath);
            yield* repo.clearBookSynced(book.id);
          }
          return yield* repo.getBook(book.id);
        });

      const loadAllBooksForMatching = (): Effect.Effect<
        ReadonlyArray<Book>,
        DatabaseError
      > =>
        Effect.gen(function* () {
          const pageSize = 2000;
          const all: Book[] = [];
          let offset = 0;
          while (true) {
            const page = yield* repo.listBooks({ limit: pageSize, offset });
            all.push(...page);
            if (page.length < pageSize) {
              break;
            }
            offset += pageSize;
          }
          return all;
        });

      const importClippings = (
        input: ImportClippingsInput,
      ): Effect.Effect<
        ImportClippingsResult,
        ValidationError | KindleTransportError | DatabaseError
      > =>
        Effect.gen(function* () {
          let rawText: string;
          if (input.source === "device") {
            const profile = yield* getDeviceProfile();
            rawText = yield* kindleTransport.readClippings(profile);
          } else {
            if (
              input.rawText === undefined ||
              input.rawText.trim().length === 0
            ) {
              return yield* Effect.fail(
                new ValidationError({
                  message: "rawText is required when source is 'text'",
                  field: "rawText",
                }),
              );
            }
            rawText = input.rawText;
          }

          const parsed = parseMyClippings(rawText);
          if (parsed.length === 0) {
            return { inserted: 0, total: 0, linked: 0 };
          }

          const books = yield* loadAllBooksForMatching();
          let linked = 0;
          const items = parsed.map((clipping) => {
            const bookId = matchClippingToBookId(clipping, books);
            if (bookId !== null) {
              linked += 1;
            }
            return {
              bookId,
              bookTitle: clipping.bookTitle,
              author: clipping.author,
              clippingType: clipping.clippingType,
              location: clipping.location,
              page: clipping.page,
              addedAt: clipping.addedAt,
              content: clipping.content,
              fingerprint: clipping.fingerprint,
            };
          });

          const { inserted, total } = yield* repo.upsertHighlights(items);
          return { inserted, total, linked };
        });

      return {
        listBooks: (query) => repo.listBooks(query),
        getBook: (id) => repo.getBook(id),
        createBook: (input) => repo.createBook(input),
        updateBook: (id, input) => repo.updateBook(id, input),
        deleteBook,
        importBook,
        previewCalibreImport: (calibreDir) =>
          calibreImporter.preview(calibreDir),
        importCalibreLibrary: (calibreDir) =>
          calibreImporter.importLibrary(calibreDir),
        getBookCover,
        searchMetadata,
        applyMetadata,
        listCollections: () => repo.listCollections(),
        getCollection: (id) => repo.getCollection(id),
        createCollection: (input) => repo.createCollection(input),
        updateCollection: (id, input) => repo.updateCollection(id, input),
        deleteCollection: (id) => repo.deleteCollection(id),
        addBooksToCollection: (collectionId, bookIds) =>
          repo.addBooksToCollection(collectionId, bookIds),
        removeBooksFromCollection: (collectionId, bookIds) =>
          repo.removeBooksFromCollection(collectionId, bookIds),
        setCollectionBooks: (collectionId, bookIds) =>
          repo.setCollectionBooks(collectionId, bookIds),
        getFacets: () => repo.getFacets(),
        getHealth: () =>
          Effect.all([repo.countBooks(), calibreConverter.isAvailable()]).pipe(
            Effect.map(
              ([bookCount, calibreAvailable]): HealthResponse => ({
                ok: true,
                service: "folio-daemon",
                version: config.version,
                dataDir: config.dataDir,
                bookCount,
                calibreAvailable,
              }),
            ),
          ),
        getDeviceProfile,
        updateDeviceProfile,
        getDeviceStatus,
        syncBookToKindle,
        unsyncBookFromKindle,
        importClippings,
        listHighlights: (query) => repo.listHighlights(query),
        deleteHighlight: (id) => repo.deleteHighlight(id),
        getReadingProgress: (bookId) => repo.getReadingProgress(bookId),
        updateReadingProgress: (bookId, input) =>
          repo.upsertReadingProgress(bookId, input),
        getBookFormatFile,
        getEpubManifest,
        getEpubResource,
      };
    }),
  );
}
