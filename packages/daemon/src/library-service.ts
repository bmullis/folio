import { Context, Effect, Layer } from "effect";
import type {
  Book,
  BookNotFoundError,
  CreateBookInput,
  DatabaseError,
  HealthResponse,
  LibraryFacets,
  ListBooksQuery,
  UpdateBookInput,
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
