import path from "node:path";
import { Context, Effect, Layer } from "effect";
import {
  DatabaseError,
  ValidationError,
  type ApplyMetadataInput,
  type Book,
  type BookNotFoundError,
  type Collection,
  type CollectionNotFoundError,
  type CreateBookInput,
  type CreateCollectionInputEncoded,
  type HealthResponse,
  type ImportBookResponse,
  type LibraryFacets,
  type ListBooksQuery,
  type MetadataCandidate,
  type MetadataFetchError,
  type MetadataSearchQuery,
  type StorageError,
  type UpdateBookInput,
  type UpdateCollectionInput,
} from "@folio/schema";
import { LibraryRepo } from "./db";
import { EpubExtractor } from "./epub";
import {
  FileStorage,
  normalizeFormatExtension,
  type CoverData,
} from "./file-storage";
import { MetadataFetcher } from "./metadata-fetch";

export interface LibraryServiceConfig {
  readonly dataDir: string;
  readonly version: string;
  readonly calibreAvailable: boolean;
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
}

export class LibraryService extends Context.Tag(
  "@folio/daemon/LibraryService",
)<LibraryService, LibraryServiceShape>() {}

export function makeLibraryServiceLayer(
  config: LibraryServiceConfig,
): Layer.Layer<
  LibraryService,
  never,
  LibraryRepo | FileStorage | EpubExtractor | MetadataFetcher
> {
  return Layer.effect(
    LibraryService,
    Effect.gen(function* () {
      const repo = yield* LibraryRepo;
      const storage = yield* FileStorage;
      const epubExtractor = yield* EpubExtractor;
      const metadataFetcher = yield* MetadataFetcher;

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

      return {
        listBooks: (query) => repo.listBooks(query),
        getBook: (id) => repo.getBook(id),
        createBook: (input) => repo.createBook(input),
        updateBook: (id, input) => repo.updateBook(id, input),
        deleteBook,
        importBook,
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
          repo.countBooks().pipe(
            Effect.map(
              (bookCount): HealthResponse => ({
                ok: true,
                service: "folio-daemon",
                version: config.version,
                dataDir: config.dataDir,
                bookCount,
                calibreAvailable: config.calibreAvailable,
              }),
            ),
          ),
      };
    }),
  );
}
