import { describe, expect, test } from "bun:test";
import type { LibraryFacets } from "@folio/schema";
import {
  formatConnectionBannerContent,
  shouldPollDaemonSupervisor,
} from "../src/native/daemon-supervisor";
import {
  buildListBooksQuery,
  buildSidebarItems,
  createInitialLibraryState,
  getSelectionHeading,
  libraryReducer,
  parseSidebarSelectionId,
  sidebarSelectionToId,
  type SidebarSelection,
} from "../src/state/library-state";

const sampleFacets: LibraryFacets = {
  totalBooks: 15,
  readingCount: 3,
  unreadCount: 8,
  finishedCount: 4,
  syncedCount: 5,
  highlightsCount: 42,
  collections: [
    { id: 1, name: "Weekend Reads", symbolName: "bookmark", bookCount: 4 },
    { id: 2, name: "Classics", symbolName: "star", bookCount: 6 },
  ],
  authors: [
    { name: "Ursula K. Le Guin", count: 3 },
    { name: "Gene Wolfe", count: 2 },
  ],
  series: [{ name: "Book of the New Sun", count: 2 }],
  tags: [
    { name: "sci-fi", count: 9 },
    { name: "history:ancient", count: 1 },
  ],
};

describe("sidebarSelectionToId & parseSidebarSelectionId", () => {
  test("round-trips every sidebar selection variant including values containing colons", () => {
    const variants: SidebarSelection[] = [
      { kind: "all" },
      { kind: "status", status: "reading" },
      { kind: "status", status: "unread" },
      { kind: "status", status: "finished" },
      { kind: "synced" },
      { kind: "highlights" },
      { kind: "kindle" },
      { kind: "collection", collectionId: 42 },
      { kind: "author", author: "Author: With Colon" },
      { kind: "series", series: "Series: Part 1" },
      { kind: "tag", tag: "history:ancient" },
    ];

    for (const selection of variants) {
      const id = sidebarSelectionToId(selection);
      expect(parseSidebarSelectionId(id)).toEqual(selection);
    }
  });

  test("returns null for section header IDs or malformed IDs", () => {
    expect(parseSidebarSelectionId("section:library")).toBeNull();
    expect(parseSidebarSelectionId("status:unknown")).toBeNull();
    expect(parseSidebarSelectionId("collection:abc")).toBeNull();
    expect(parseSidebarSelectionId("unknown")).toBeNull();
  });
});

describe("buildListBooksQuery", () => {
  test("maps each sidebar filter, search query, and sort into ListBooksQuery", () => {
    const base = {
      searchQuery: "  le guin  ",
      sortBy: "title" as const,
      sortDir: "asc" as const,
    };

    expect(buildListBooksQuery({ ...base, selection: { kind: "all" } })).toEqual(
      {
        search: "le guin",
        sortBy: "title",
        sortDir: "asc",
      },
    );

    expect(
      buildListBooksQuery({
        ...base,
        searchQuery: "   ",
        selection: { kind: "status", status: "reading" },
      }),
    ).toEqual({
      status: "reading",
      sortBy: "title",
      sortDir: "asc",
    });

    expect(
      buildListBooksQuery({
        ...base,
        searchQuery: "",
        selection: { kind: "synced" },
      }),
    ).toEqual({
      syncedOnly: true,
      sortBy: "title",
      sortDir: "asc",
    });

    expect(
      buildListBooksQuery({
        ...base,
        searchQuery: "",
        selection: { kind: "collection", collectionId: 7 },
      }),
    ).toEqual({
      collectionId: 7,
      sortBy: "title",
      sortDir: "asc",
    });

    expect(
      buildListBooksQuery({
        ...base,
        searchQuery: "",
        selection: { kind: "author", author: "Gene Wolfe" },
      }),
    ).toEqual({
      author: "Gene Wolfe",
      sortBy: "title",
      sortDir: "asc",
    });

    expect(
      buildListBooksQuery({
        ...base,
        searchQuery: "",
        selection: { kind: "series", series: "Book of the New Sun" },
      }),
    ).toEqual({
      series: "Book of the New Sun",
      sortBy: "title",
      sortDir: "asc",
    });

    expect(
      buildListBooksQuery({
        ...base,
        searchQuery: "",
        selection: { kind: "tag", tag: "sci-fi" },
      }),
    ).toEqual({
      tag: "sci-fi",
      sortBy: "title",
      sortDir: "asc",
    });
  });

  test("returns null for highlights and kindle selections", () => {
    expect(
      buildListBooksQuery({
        selection: { kind: "highlights" },
        searchQuery: "quote",
        sortBy: "updated_at",
        sortDir: "desc",
      }),
    ).toBeNull();
    expect(
      buildListBooksQuery({
        selection: { kind: "kindle" },
        searchQuery: "quote",
        sortBy: "updated_at",
        sortDir: "desc",
      }),
    ).toBeNull();
  });
});

describe("libraryReducer", () => {
  test("handles daemon connection lifecycle transitions", () => {
    let state = createInitialLibraryState();
    expect(state.connectionState).toBe("connecting");

    state = libraryReducer(state, {
      type: "CONNECTION_FAILED",
      message: "Daemon unreachable",
    });
    expect(state.connectionState).toBe("disconnected");
    expect(state.connectionError).toBe("Daemon unreachable");

    state = libraryReducer(state, { type: "CONNECTION_CHECKING" });
    expect(state.connectionState).toBe("connecting");
    expect(state.connectionError).toBeNull();

    state = libraryReducer(state, {
      type: "CONNECTION_SUCCEEDED",
      health: {
        ok: true,
        service: "folio-daemon",
        version: "0.1.0",
        dataDir: "/tmp/folio",
        bookCount: 15,
        calibreAvailable: false,
      },
    });
    expect(state.connectionState).toBe("connected");
    expect(state.health?.bookCount).toBe(15);
  });

  test("CONNECTION_CHECKING while connected keeps connected state and preserves data without flashing banner or polling", () => {
    const sampleBook = {
      id: 1,
      title: "The Left Hand of Darkness",
      sortTitle: "left hand of darkness",
      authors: ["Ursula K. Le Guin"],
      series: null,
      seriesIndex: null,
      description: null,
      publisher: null,
      publishedDate: null,
      language: null,
      isbn: null,
      rating: null,
      readingStatus: "reading" as const,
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

    let state = libraryReducer(createInitialLibraryState(), {
      type: "CONNECTION_SUCCEEDED",
      health: {
        ok: true,
        service: "folio-daemon",
        version: "0.1.0",
        dataDir: "/tmp/folio",
        bookCount: 15,
        calibreAvailable: false,
      },
    });
    state = libraryReducer(state, {
      type: "FACETS_LOADED",
      facets: sampleFacets,
    });
    state = libraryReducer(state, {
      type: "BOOKS_LOADED",
      books: [sampleBook],
    });

    const next = libraryReducer(state, { type: "CONNECTION_CHECKING" });

    expect(next).toBe(state);
    expect(next.connectionState).toBe("connected");
    expect(next.health).toEqual(state.health);
    expect(next.facets).toEqual(sampleFacets);
    expect(next.books).toEqual([sampleBook]);
    expect(
      formatConnectionBannerContent({
        connectionState: next.connectionState,
        errorMessage: next.connectionError,
        supervisorStatus: {
          state: "running",
          managed: true,
          logPath: "/Users/alice/Library/Logs/Folio/daemon.log",
          restartCount: 0,
        },
        bridgeAvailable: true,
        isRestarting: false,
      }).visible,
    ).toBe(false);
    expect(shouldPollDaemonSupervisor(next.connectionState, null, true)).toBe(
      false,
    );
  });

  test("CONNECTION_CHECKING while disconnected transitions to connecting and clears connectionError", () => {
    let state = libraryReducer(createInitialLibraryState(), {
      type: "CONNECTION_FAILED",
      message: "Connection refused",
    });
    expect(state.connectionState).toBe("disconnected");
    expect(state.connectionError).toBe("Connection refused");

    state = libraryReducer(state, { type: "CONNECTION_CHECKING" });
    expect(state.connectionState).toBe("connecting");
    expect(state.connectionError).toBeNull();
  });

  test("handles view mode, sort field defaults, sort direction toggle, and book selection", () => {
    let state = createInitialLibraryState();
    expect(state.viewMode).toBe("grid");
    expect(state.sortBy).toBe("updated_at");
    expect(state.sortDir).toBe("desc");

    state = libraryReducer(state, { type: "SET_VIEW_MODE", viewMode: "list" });
    expect(state.viewMode).toBe("list");

    state = libraryReducer(state, { type: "SET_SORT_BY", sortBy: "title" });
    expect(state.sortBy).toBe("title");
    expect(state.sortDir).toBe("asc");

    state = libraryReducer(state, { type: "TOGGLE_SORT_DIR" });
    expect(state.sortDir).toBe("desc");

    state = libraryReducer(state, { type: "SET_SORT_BY", sortBy: "rating" });
    expect(state.sortBy).toBe("rating");
    expect(state.sortDir).toBe("desc");

    state = libraryReducer(state, { type: "SELECT_BOOK", bookId: 42 });
    expect(state.selectedBookId).toBe(42);

    state = libraryReducer(state, {
      type: "SELECT_SIDEBAR",
      selection: { kind: "highlights" },
    });
    expect(state.selectedBookId).toBeNull();
  });

  test("handles BOOK_UPDATED and BOOK_DELETED actions", () => {
    const book1 = {
      id: 1,
      title: "Original",
      sortTitle: "original",
      authors: ["Author"],
      series: null,
      seriesIndex: null,
      description: null,
      publisher: null,
      publishedDate: null,
      language: null,
      isbn: null,
      rating: null,
      readingStatus: "unread" as const,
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

    let state = libraryReducer(createInitialLibraryState(), {
      type: "BOOKS_LOADED",
      books: [book1],
    });
    state = libraryReducer(state, { type: "SELECT_BOOK", bookId: 1 });

    state = libraryReducer(state, {
      type: "BOOK_UPDATED",
      book: { ...book1, title: "Updated Title" },
    });
    expect(state.books[0]?.title).toBe("Updated Title");
    expect(state.selectedBookId).toBe(1);

    state = libraryReducer(state, { type: "BOOK_DELETED", bookId: 1 });
    expect(state.books).toHaveLength(0);
    expect(state.selectedBookId).toBeNull();
  });
});

describe("buildSidebarItems & getSelectionHeading", () => {
  test("builds Library, Collections, Authors, Series, and Tags sections with counts", () => {
    const items = buildSidebarItems(sampleFacets);
    const ids = items.map((item) => item.id);

    expect(ids).toContain("section:library");
    expect(ids).toContain("all");
    expect(ids).toContain("status:reading");
    expect(ids).toContain("status:unread");
    expect(ids).toContain("status:finished");
    expect(ids).toContain("synced");
    expect(ids).toContain("highlights");
    expect(ids).toContain("section:collections");
    expect(ids).toContain("collection:1");
    expect(ids).toContain("section:authors");
    expect(ids).toContain("author:Ursula K. Le Guin");
    expect(ids).toContain("section:series");
    expect(ids).toContain("series:Book of the New Sun");
    expect(ids).toContain("section:tags");
    expect(ids).toContain("tag:history:ancient");

    const allRow = items.find((item) => item.id === "all");
    expect(allRow?.badge).toBe("15");
    const collectionRow = items.find((item) => item.id === "collection:1");
    expect(collectionRow?.symbolName).toBe("bookmark");
    expect(collectionRow?.badge).toBe("4");
  });

  test("omits empty dynamic sections when facets are null", () => {
    const items = buildSidebarItems(null);
    const ids = items.map((item) => item.id);
    expect(ids).toContain("section:library");
    expect(ids).not.toContain("section:collections");
    expect(ids).not.toContain("section:authors");
    expect(ids).not.toContain("section:series");
    expect(ids).not.toContain("section:tags");
  });

  test("formats human-readable headings for each selection", () => {
    expect(getSelectionHeading({ kind: "all" }, sampleFacets)).toBe(
      "All Books",
    );
    expect(
      getSelectionHeading({ kind: "status", status: "reading" }, sampleFacets),
    ).toBe("Reading");
    expect(getSelectionHeading({ kind: "synced" }, sampleFacets)).toBe(
      "Synced to Kindle",
    );
    expect(getSelectionHeading({ kind: "highlights" }, sampleFacets)).toBe(
      "Highlights",
    );
    expect(
      getSelectionHeading({ kind: "collection", collectionId: 1 }, sampleFacets),
    ).toBe("Weekend Reads");
    expect(
      getSelectionHeading({ kind: "author", author: "Gene Wolfe" }, sampleFacets),
    ).toBe("Gene Wolfe");
    expect(
      getSelectionHeading({ kind: "tag", tag: "sci-fi" }, sampleFacets),
    ).toBe("#sci-fi");
  });
});
