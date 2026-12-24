import { Context, Effect, Layer } from "effect";
import type {
  Book,
  BookNotFoundError,
  Collection,
  CollectionNotFoundError,
  CreateBookInput,
  CreateCollectionInputEncoded,
  DatabaseError,
  HealthResponse,
  LibraryFacets,
  ListBooksQuery,
  UpdateBookInput,
  UpdateCollectionInput,
  ValidationError,
} from "@folio/schema";
import { LibraryRepo } from "./db";

export interface LibraryServiceConfig {
  readonly dataDir: string;
  readonly version: string;
  readonly calibreAvailable: boolean;
}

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
  ) => Effect.Effect<Book, BookNotFoundError | DatabaseError>;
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
): Layer.Layer<LibraryService, never, LibraryRepo> {
  return Layer.effect(
    LibraryService,
    Effect.gen(function* () {
      const repo = yield* LibraryRepo;

      return {
        listBooks: (query) => repo.listBooks(query),
        getBook: (id) => repo.getBook(id),
        createBook: (input) => repo.createBook(input),
        updateBook: (id, input) => repo.updateBook(id, input),
        deleteBook: (id) => repo.deleteBook(id),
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
            Effect.map((bookCount): HealthResponse => ({
              ok: true,
              service: "folio-daemon",
              version: config.version,
              dataDir: config.dataDir,
              bookCount,
              calibreAvailable: config.calibreAvailable,
            })),
          ),
      };
    }),
  );
}
