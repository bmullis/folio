import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, Layer, Schema } from "effect";
import {
  Book,
  CalibreMissingError,
  Collection,
  ErrorResponse,
  LibraryFacets,
} from "@folio/schema";
import {
  CalibreConverter,
  CALIBRE_INSTALL_GUIDANCE,
} from "../src/calibre-converter";
import { CalibreImporterLive } from "../src/calibre-importer";
import { makeLibraryRepoFromDatabaseLayer } from "../src/db";
import { EpubExtractorLive } from "../src/epub";
import { makeFileStorageLayer } from "../src/file-storage";
import { KindleTransportLive } from "../src/kindle-transport";
import { makeLibraryServiceLayer } from "../src/library-service";
import { MetadataFetcherLive } from "../src/metadata-fetch";
import { createRouter, type HttpRouter } from "../src/http-router";

const BooksArray = Schema.Array(Book);
const CollectionsArray = Schema.Array(Collection);

interface TestContext {
  readonly db: Database;
  readonly router: HttpRouter;
  readonly tempDir: string;
}

function makeTestContext(): TestContext {
  const db = new Database(":memory:");
  const tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "folio-collections-api-"),
  );
  const repoLayer = makeLibraryRepoFromDatabaseLayer(db);
  const storageLayer = makeFileStorageLayer({
    booksDir: path.join(tempDir, "books"),
    coversDir: path.join(tempDir, "covers"),
  });
  const unavailableCalibreLayer = Layer.succeed(CalibreConverter, {
    isAvailable: () => Effect.succeed(false),
    convert: () =>
      Effect.fail(new CalibreMissingError({ message: CALIBRE_INSTALL_GUIDANCE })),
  });
  const serviceLayer = makeLibraryServiceLayer({
    dataDir: "/tmp/folio-test",
    version: "0.1.0",
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        repoLayer,
        storageLayer,
        EpubExtractorLive,
        MetadataFetcherLive,
        unavailableCalibreLayer,
        CalibreImporterLive.pipe(
          Layer.provide(Layer.mergeAll(repoLayer, storageLayer)),
        ),
        KindleTransportLive,
      ),
    ),
  );

  return {
    db,
    router: createRouter(serviceLayer),
    tempDir,
  };
}

async function createBookViaHttp(
  router: HttpRouter,
  payload: Record<string, unknown>,
): Promise<Book> {
  const res = await router.handle(
    new Request("http://127.0.0.1:4747/api/books", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  expect(res.status).toBe(201);
  return Schema.decodeUnknownSync(Book)(await res.json());
}

async function createCollectionViaHttp(
  router: HttpRouter,
  payload: Record<string, unknown>,
): Promise<Collection> {
  const res = await router.handle(
    new Request("http://127.0.0.1:4747/api/collections", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  expect(res.status).toBe(201);
  return Schema.decodeUnknownSync(Collection)(await res.json());
}

describe("HTTP daemon Collections & Tags API", () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = makeTestContext();
  });

  afterEach(async () => {
    await ctx.router.dispose();
    ctx.db.close();
    fs.rmSync(ctx.tempDir, { recursive: true, force: true });
  });

  test("CRUD lifecycle for Collections: create, list, get, update, delete", async () => {
    // Initially empty
    const emptyRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/collections"),
    );
    expect(emptyRes.status).toBe(200);
    expect(
      Schema.decodeUnknownSync(CollectionsArray)(await emptyRes.json()),
    ).toEqual([]);

    // Create with default symbolName ("folder") and trimmed name
    const favorites = await createCollectionViaHttp(ctx.router, {
      name: "  Favorites  ",
    });
    expect(favorites.name).toBe("Favorites");
    expect(favorites.symbolName).toBe("folder");
    expect(favorites.bookCount).toBe(0);
    expect(favorites.bookIds).toEqual([]);

    // Create with explicit symbolName
    const sciFi = await createCollectionViaHttp(ctx.router, {
      name: "Sci-Fi Classics",
      symbolName: "sparkles",
    });
    expect(sciFi.name).toBe("Sci-Fi Classics");
    expect(sciFi.symbolName).toBe("sparkles");

    // GET /api/collections lists sorted by name case-insensitively
    const listRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/collections"),
    );
    expect(listRes.status).toBe(200);
    const listed = Schema.decodeUnknownSync(CollectionsArray)(
      await listRes.json(),
    );
    expect(listed.map((c) => c.name)).toEqual(["Favorites", "Sci-Fi Classics"]);

    // GET /api/collections/:id
    const getRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${sciFi.id}`),
    );
    expect(getRes.status).toBe(200);
    expect(Schema.decodeUnknownSync(Collection)(await getRes.json())).toEqual(
      sciFi,
    );

    // PATCH /api/collections/:id updates name and symbolName
    const patchRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${favorites.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "  All-Time Favorites  ",
          symbolName: "star.fill",
        }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const updated = Schema.decodeUnknownSync(Collection)(await patchRes.json());
    expect(updated.id).toBe(favorites.id);
    expect(updated.name).toBe("All-Time Favorites");
    expect(updated.symbolName).toBe("star.fill");

    // DELETE /api/collections/:id deletes the Collection and returns it
    const deleteRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${sciFi.id}`, {
        method: "DELETE",
      }),
    );
    expect(deleteRes.status).toBe(200);
    const deleted = Schema.decodeUnknownSync(Collection)(
      await deleteRes.json(),
    );
    expect(deleted.id).toBe(sciFi.id);

    const afterDeleteRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${sciFi.id}`),
    );
    expect(afterDeleteRes.status).toBe(404);
  });

  test("adds, removes, and reorders Books in a Collection while preserving sort_order and updating facets", async () => {
    const dune = await createBookViaHttp(ctx.router, { title: "Dune" });
    const hyperion = await createBookViaHttp(ctx.router, { title: "Hyperion" });
    const piranesi = await createBookViaHttp(ctx.router, { title: "Piranesi" });

    const readingList = await createCollectionViaHttp(ctx.router, {
      name: "Reading List",
      symbolName: "bookmark",
    });

    // POST /api/collections/:id/books adds books in order
    const addRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/collections/${readingList.id}/books`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [dune.id, hyperion.id] }),
        },
      ),
    );
    expect(addRes.status).toBe(200);
    const afterAdd = Schema.decodeUnknownSync(Collection)(await addRes.json());
    expect(afterAdd.bookCount).toBe(2);
    expect(afterAdd.bookIds).toEqual([dune.id, hyperion.id]);

    // Adding an existing book + a new book is idempotent for existing and appends the new one
    const addMoreRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/collections/${readingList.id}/books`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [dune.id, piranesi.id] }),
        },
      ),
    );
    expect(addMoreRes.status).toBe(200);
    const afterAddMore = Schema.decodeUnknownSync(Collection)(
      await addMoreRes.json(),
    );
    expect(afterAddMore.bookCount).toBe(3);
    expect(afterAddMore.bookIds).toEqual([dune.id, hyperion.id, piranesi.id]);

    // PUT /api/collections/:id/books replaces and reorders membership
    const reorderRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/collections/${readingList.id}/books`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [piranesi.id, dune.id] }),
        },
      ),
    );
    expect(reorderRes.status).toBe(200);
    const afterReorder = Schema.decodeUnknownSync(Collection)(
      await reorderRes.json(),
    );
    expect(afterReorder.bookCount).toBe(2);
    expect(afterReorder.bookIds).toEqual([piranesi.id, dune.id]);

    // GET /api/books?collectionId=... returns exact matching Books
    const filteredRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/books?collectionId=${readingList.id}&sortBy=title&sortDir=asc`,
      ),
    );
    expect(filteredRes.status).toBe(200);
    const filteredBooks = Schema.decodeUnknownSync(BooksArray)(
      await filteredRes.json(),
    );
    expect(filteredBooks.map((b) => b.title)).toEqual(["Dune", "Piranesi"]);
    expect(filteredBooks[0]?.collectionIds).toEqual([readingList.id]);
    expect(filteredBooks[0]?.collectionNames).toEqual(["Reading List"]);

    // DELETE /api/collections/:id/books removes specified Books
    const removeRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/collections/${readingList.id}/books`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [dune.id] }),
        },
      ),
    );
    expect(removeRes.status).toBe(200);
    const afterRemove = Schema.decodeUnknownSync(Collection)(
      await removeRes.json(),
    );
    expect(afterRemove.bookCount).toBe(1);
    expect(afterRemove.bookIds).toEqual([piranesi.id]);

    // Facets reflect the updated count
    const facetsRes = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/facets"),
    );
    const facets = Schema.decodeUnknownSync(LibraryFacets)(
      await facetsRes.json(),
    );
    expect(facets.collections).toEqual([
      {
        id: readingList.id,
        name: "Reading List",
        symbolName: "bookmark",
        bookCount: 1,
      },
    ]);

    // PUT /api/collections/:id/books with empty array clears membership
    const clearRes = await ctx.router.handle(
      new Request(
        `http://127.0.0.1:4747/api/collections/${readingList.id}/books`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [] }),
        },
      ),
    );
    expect(clearRes.status).toBe(200);
    const cleared = Schema.decodeUnknownSync(Collection)(await clearRes.json());
    expect(cleared.bookCount).toBe(0);
    expect(cleared.bookIds).toEqual([]);
  });

  test("deleting a Collection removes memberships without deleting the underlying Books", async () => {
    const dune = await createBookViaHttp(ctx.router, { title: "Dune" });
    const shelf = await createCollectionViaHttp(ctx.router, {
      name: "To Delete",
      symbolName: "tray",
    });

    const addRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${shelf.id}/books`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bookIds: [dune.id] }),
      }),
    );
    expect(addRes.status).toBe(200);

    const delRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${shelf.id}`, {
        method: "DELETE",
      }),
    );
    expect(delRes.status).toBe(200);

    // Underlying Book still exists and has no collection memberships
    const bookRes = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${dune.id}`),
    );
    expect(bookRes.status).toBe(200);
    const reloaded = Schema.decodeUnknownSync(Book)(await bookRes.json());
    expect(reloaded.id).toBe(dune.id);
    expect(reloaded.collectionIds).toEqual([]);
    expect(reloaded.collectionNames).toEqual([]);

    // Facets no longer list the deleted Collection, totalBooks unchanged
    const facets = Schema.decodeUnknownSync(LibraryFacets)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/facets"),
        )
      ).json(),
    );
    expect(facets.totalBooks).toBe(1);
    expect(facets.collections).toEqual([]);
  });

  test("updating Book tags (tags, addTags, removeTags) handles case-insensitivity, FTS5 search, tag filtering, and facets cleanup", async () => {
    const dune = await createBookViaHttp(ctx.router, {
      title: "Dune",
      tags: ["Sci-Fi", "Classic"],
    });
    const hyperion = await createBookViaHttp(ctx.router, {
      title: "Hyperion",
      tags: ["sci-fi"],
    });

    // Case-insensitive tag filter returns both books
    const byTagRes = await ctx.router.handle(
      new Request(
        "http://127.0.0.1:4747/api/books?tag=SCI-FI&sortBy=title&sortDir=asc",
      ),
    );
    expect(byTagRes.status).toBe(200);
    const byTag = Schema.decodeUnknownSync(BooksArray)(await byTagRes.json());
    expect(byTag.map((b) => b.title)).toEqual(["Dune", "Hyperion"]);

    // Facets count "Sci-Fi" as 2 (case-insensitively deduplicated) and "Classic" as 1
    let facets = Schema.decodeUnknownSync(LibraryFacets)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/facets"),
        )
      ).json(),
    );
    expect(facets.tags).toEqual([
      { name: "Sci-Fi", count: 2 },
      { name: "Classic", count: 1 },
    ]);

    // addTags + removeTags (case-insensitive) on Dune
    const patchRes1 = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${dune.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          addTags: ["ecology", "SCI-FI"],
          removeTags: ["classic"],
        }),
      }),
    );
    expect(patchRes1.status).toBe(200);
    const patchedDune = Schema.decodeUnknownSync(Book)(await patchRes1.json());
    expect(patchedDune.tags).toEqual(["ecology", "Sci-Fi"]);

    // FTS5 reflects added tag and removes deleted tag
    const searchEcology = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?search=ecology"),
        )
      ).json(),
    );
    expect(searchEcology.map((b) => b.id)).toEqual([dune.id]);

    const searchClassic = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?search=classic"),
        )
      ).json(),
    );
    expect(searchClassic).toEqual([]);

    // Facets no longer includes unused "Classic" tag
    facets = Schema.decodeUnknownSync(LibraryFacets)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/facets"),
        )
      ).json(),
    );
    expect(facets.tags).toEqual([
      { name: "Sci-Fi", count: 2 },
      { name: "ecology", count: 1 },
    ]);

    // Replacing tags via `tags: [...]` clears old tags and updates facets + FTS5
    const patchRes2 = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/books/${hyperion.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tags: ["space-opera"],
        }),
      }),
    );
    expect(patchRes2.status).toBe(200);
    const patchedHyperion = Schema.decodeUnknownSync(Book)(
      await patchRes2.json(),
    );
    expect(patchedHyperion.tags).toEqual(["space-opera"]);

    facets = Schema.decodeUnknownSync(LibraryFacets)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/facets"),
        )
      ).json(),
    );
    expect(facets.tags).toEqual([
      { name: "ecology", count: 1 },
      { name: "Sci-Fi", count: 1 },
      { name: "space-opera", count: 1 },
    ]);

    // Filter by updated tag
    const spaceOperaBooks = Schema.decodeUnknownSync(BooksArray)(
      await (
        await ctx.router.handle(
          new Request("http://127.0.0.1:4747/api/books?tag=space-opera"),
        )
      ).json(),
    );
    expect(spaceOperaBooks.map((b) => b.id)).toEqual([hyperion.id]);

    // Unused tag rows are cleaned up in the tags table
    const remainingTags = ctx.db
      .query("SELECT name FROM tags ORDER BY name COLLATE NOCASE ASC")
      .all();
    expect(remainingTags).toEqual([
      { name: "ecology" },
      { name: "Sci-Fi" },
      { name: "space-opera" },
    ]);
  });

  test("returns structured 400, 404, and 405 errors on Collection endpoints", async () => {
    // 400 on invalid JSON or empty name
    const badJson = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{bad",
      }),
    );
    expect(badJson.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await badJson.json()).error,
    ).toBe("ValidationError");

    const emptyName = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "   " }),
      }),
    );
    expect(emptyName.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await emptyName.json()).error,
    ).toBe("ValidationError");

    // 400 on duplicate collection name (case-insensitive) on create and rename
    const first = await createCollectionViaHttp(ctx.router, {
      name: "Favorites",
    });
    const second = await createCollectionViaHttp(ctx.router, {
      name: "Archive",
    });
    const dup = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "favorites" }),
      }),
    );
    expect(dup.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await dup.json()).error,
    ).toBe("ValidationError");

    const dupRename = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${second.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "FAVORITES" }),
      }),
    );
    expect(dupRename.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await dupRename.json()).error,
    ).toBe("ValidationError");

    // 400 on invalid collection IDs
    for (const badId of ["abc", "0", "-3"]) {
      const res = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/collections/${badId}`),
      );
      expect(res.status).toBe(400);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await res.json()).error,
      ).toBe("ValidationError");

      const booksRes = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/collections/${badId}/books`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [] }),
        }),
      );
      expect(booksRes.status).toBe(400);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await booksRes.json()).error,
      ).toBe("ValidationError");
    }

    // 400 on invalid bookIds payload
    const badBooksBody = await ctx.router.handle(
      new Request(`http://127.0.0.1:4747/api/collections/${first.id}/books`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bookIds: ["not-an-int"] }),
      }),
    );
    expect(badBooksBody.status).toBe(400);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await badBooksBody.json()).error,
    ).toBe("ValidationError");

    // 404 on missing collection for GET, PATCH, DELETE
    for (const method of ["GET", "PATCH", "DELETE"]) {
      const res = await ctx.router.handle(
        new Request("http://127.0.0.1:4747/api/collections/99999", {
          method,
          ...(method === "PATCH"
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ name: "New Name" }),
              }
            : {}),
        }),
      );
      expect(res.status).toBe(404);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await res.json()).error,
      ).toBe("CollectionNotFoundError");
    }

    // 404 on missing collection for POST, DELETE, PUT /books
    for (const method of ["POST", "DELETE", "PUT"]) {
      const res = await ctx.router.handle(
        new Request("http://127.0.0.1:4747/api/collections/99999/books", {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [] }),
        }),
      );
      expect(res.status).toBe(404);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await res.json()).error,
      ).toBe("CollectionNotFoundError");
    }

    // 404 BookNotFoundError when adding or setting nonexistent book IDs
    for (const method of ["POST", "PUT"]) {
      const res = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/collections/${first.id}/books`, {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookIds: [99999] }),
        }),
      );
      expect(res.status).toBe(404);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await res.json()).error,
      ).toBe("BookNotFoundError");
    }

    // 405 on unsupported methods
    const badColRoot = await ctx.router.handle(
      new Request("http://127.0.0.1:4747/api/collections", { method: "DELETE" }),
    );
    expect(badColRoot.status).toBe(405);
    expect(
      Schema.decodeUnknownSync(ErrorResponse)(await badColRoot.json()).error,
    ).toBe("MethodNotAllowedError");

    for (const idSegment of ["1", "abc"]) {
      const badColId = await ctx.router.handle(
        new Request(`http://127.0.0.1:4747/api/collections/${idSegment}`, {
          method: "PUT",
        }),
      );
      expect(badColId.status).toBe(405);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await badColId.json()).error,
      ).toBe("MethodNotAllowedError");

      const badColBooks = await ctx.router.handle(
        new Request(
          `http://127.0.0.1:4747/api/collections/${idSegment}/books`,
          { method: "GET" },
        ),
      );
      expect(badColBooks.status).toBe(405);
      expect(
        Schema.decodeUnknownSync(ErrorResponse)(await badColBooks.json()).error,
      ).toBe("MethodNotAllowedError");
    }
  });
});
