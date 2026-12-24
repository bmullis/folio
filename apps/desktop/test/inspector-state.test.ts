import { describe, expect, test } from "bun:test";
import type { Book, MetadataCandidate } from "@folio/schema";
import {
  addTagToDraft,
  buildApplyMetadataInput,
  buildUpdateBookDiff,
  createBookDraft,
  createDefaultEnrichmentFields,
  createInitialEnrichmentState,
  enrichmentReducer,
  formatBytes,
  getMetadataSourceLabel,
  hasApplicableEnrichmentFields,
  parseAuthorsText,
  removeTagFromDraft,
  toggleCollectionInDraft,
} from "../src/state/inspector-state";

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 1,
    title: "The Left Hand of Darkness",
    sortTitle: "left hand of darkness, the",
    authors: ["Ursula K. Le Guin"],
    series: "Hainish Cycle",
    seriesIndex: 4,
    description: "A science fiction classic.",
    publisher: "Ace Books",
    publishedDate: "1969",
    language: "en",
    isbn: "9780441478125",
    rating: 4,
    readingStatus: "reading",
    coverPath: "/tmp/covers/1.jpg",
    hasCover: true,
    tags: ["sci-fi", "classic"],
    collectionIds: [10, 20],
    collectionNames: ["Favorites", "Sci-Fi"],
    formats: [
      {
        id: 100,
        bookId: 1,
        format: "epub",
        filePath: "/tmp/books/1/left-hand.epub",
        sizeBytes: 512000,
        sha256: "abc123",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    syncedToKindle: false,
    kindleRemotePath: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

describe("BookDraft & buildUpdateBookDiff", () => {
  test("createBookDraft initializes fields and detects no diff when unchanged", () => {
    const book = makeBook();
    const draft = createBookDraft(book);

    expect(draft.title).toBe("The Left Hand of Darkness");
    expect(draft.authorsText).toBe("Ursula K. Le Guin");
    expect(draft.series).toBe("Hainish Cycle");
    expect(draft.seriesIndexText).toBe("4");
    expect(draft.rating).toBe(4);
    expect(draft.readingStatus).toBe("reading");
    expect(draft.tags).toEqual(["sci-fi", "classic"]);
    expect(draft.collectionIds).toEqual([10, 20]);

    const diff = buildUpdateBookDiff(book, draft);
    expect(diff.error).toBeNull();
    expect(diff.hasChanges).toBe(false);
    expect(diff.input).toEqual({});
  });

  test("buildUpdateBookDiff returns only changed fields and nulls cleared optional fields", () => {
    const book = makeBook();
    const draft = {
      ...createBookDraft(book),
      title: "  Left Hand of Darkness  ",
      authorsText: "Ursula K. Le Guin,  Introduction by David Mitchell ",
      series: "   ",
      seriesIndexText: "",
      rating: null,
      readingStatus: "finished" as const,
      description: "",
      tags: ["sci-fi", "hugo-winner"],
      collectionIds: [10, 30],
    };

    const diff = buildUpdateBookDiff(book, draft);
    expect(diff.error).toBeNull();
    expect(diff.hasChanges).toBe(true);
    expect(diff.input).toEqual({
      title: "Left Hand of Darkness",
      authors: ["Ursula K. Le Guin", "Introduction by David Mitchell"],
      series: null,
      seriesIndex: null,
      rating: null,
      readingStatus: "finished",
      description: null,
      tags: ["sci-fi", "hugo-winner"],
      collectionIds: [10, 30],
    });
  });

  test("buildUpdateBookDiff validates empty title and invalid series index", () => {
    const book = makeBook();
    const emptyTitleDiff = buildUpdateBookDiff(book, {
      ...createBookDraft(book),
      title: "   ",
    });
    expect(emptyTitleDiff.error).toBe("Title cannot be empty.");
    expect(emptyTitleDiff.hasChanges).toBe(false);

    const badIndexDiff = buildUpdateBookDiff(book, {
      ...createBookDraft(book),
      seriesIndexText: "four",
    });
    expect(badIndexDiff.error).toBe("Series index must be a valid number.");
    expect(badIndexDiff.hasChanges).toBe(false);
  });

  test("parseAuthorsText, addTagToDraft, removeTagFromDraft, and toggleCollectionInDraft behave cleanly", () => {
    expect(parseAuthorsText("  Author One , , Author Two  ")).toEqual([
      "Author One",
      "Author Two",
    ]);

    const book = makeBook();
    let draft = createBookDraft(book);

    // Case-insensitive duplicate tag is ignored
    draft = addTagToDraft(draft, "  SCI-FI ");
    expect(draft.tags).toEqual(["sci-fi", "classic"]);

    // Blank tag is ignored
    draft = addTagToDraft(draft, "   ");
    expect(draft.tags).toEqual(["sci-fi", "classic"]);

    // New tag is added
    draft = addTagToDraft(draft, "  Nebula ");
    expect(draft.tags).toEqual(["sci-fi", "classic", "Nebula"]);

    // Case-insensitive removal
    draft = removeTagFromDraft(draft, "CLASSIC");
    expect(draft.tags).toEqual(["sci-fi", "Nebula"]);

    // Toggle collection membership
    draft = toggleCollectionInDraft(draft, 20);
    expect(draft.collectionIds).toEqual([10]);
    draft = toggleCollectionInDraft(draft, 30);
    expect(draft.collectionIds).toEqual([10, 30]);
  });
});

describe("enrichmentReducer & buildApplyMetadataInput", () => {
  const sampleCandidates: MetadataCandidate[] = [
    {
      source: "openlibrary",
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
      publisher: "Ace Books",
      publishedDate: "1969",
      description: "Winter is an alien world.",
      isbn: "9780441478125",
      tags: ["science fiction", "anthropology"],
      coverUrl: "https://covers.openlibrary.org/b/id/123-L.jpg",
    },
    {
      source: "googlebooks",
      title: "Left Hand of Darkness (50th Anniversary)",
      authors: ["Ursula K. Le Guin"],
      tags: [],
    },
  ];

  test("enrichmentReducer manages open, query edit, search lifecycle, selection, field toggles, and apply", () => {
    const book = makeBook();
    let state = createInitialEnrichmentState();
    expect(state.open).toBe(false);

    state = enrichmentReducer(state, { type: "OPEN", book });
    expect(state.open).toBe(true);
    expect(state.query).toEqual({
      title: "The Left Hand of Darkness",
      author: "Ursula K. Le Guin",
      isbn: "9780441478125",
    });

    state = enrichmentReducer(state, {
      type: "SET_QUERY_FIELD",
      field: "isbn",
      value: "",
    });
    expect(state.query.isbn).toBe("");

    state = enrichmentReducer(state, { type: "SEARCH_STARTED" });
    expect(state.searching).toBe(true);

    state = enrichmentReducer(state, {
      type: "SEARCH_SUCCEEDED",
      candidates: sampleCandidates,
    });
    expect(state.searching).toBe(false);
    expect(state.hasSearched).toBe(true);
    expect(state.selectedIndex).toBe(0);

    state = enrichmentReducer(state, { type: "SELECT_CANDIDATE", index: 1 });
    expect(state.selectedIndex).toBe(1);

    state = enrichmentReducer(state, { type: "TOGGLE_FIELD", field: "cover" });
    expect(state.fields.cover).toBe(false);

    state = enrichmentReducer(state, { type: "APPLY_STARTED" });
    expect(state.applying).toBe(true);

    state = enrichmentReducer(state, { type: "APPLY_SUCCEEDED" });
    expect(state.applying).toBe(false);
    expect(state.open).toBe(false);
  });

  test("buildApplyMetadataInput maps selected fields and respects cover toggle", () => {
    const candidate = sampleCandidates[0];
    if (candidate === undefined) {
      throw new Error("Expected candidate");
    }

    const allFields = createDefaultEnrichmentFields();
    expect(buildApplyMetadataInput(candidate, allFields)).toEqual({
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
      publisher: "Ace Books",
      publishedDate: "1969",
      description: "Winter is an alien world.",
      isbn: "9780441478125",
      tags: ["science fiction", "anthropology"],
      coverUrl: "https://covers.openlibrary.org/b/id/123-L.jpg",
      downloadCover: true,
    });

    expect(
      buildApplyMetadataInput(candidate, {
        ...allFields,
        title: false,
        tags: false,
        cover: false,
      }),
    ).toEqual({
      authors: ["Ursula K. Le Guin"],
      publisher: "Ace Books",
      publishedDate: "1969",
      description: "Winter is an alien world.",
      isbn: "9780441478125",
      downloadCover: false,
    });
  });

  test("buildApplyMetadataInput sets downloadCover: false when candidate has no coverUrl", () => {
    const candidate = sampleCandidates[1];
    if (candidate === undefined) {
      throw new Error("Expected candidate");
    }

    expect(
      buildApplyMetadataInput(candidate, createDefaultEnrichmentFields()),
    ).toEqual({
      title: "Left Hand of Darkness (50th Anniversary)",
      authors: ["Ursula K. Le Guin"],
      downloadCover: false,
    });
  });

  test("hasApplicableEnrichmentFields returns false when no available fields are selected", () => {
    const candidate = sampleCandidates[1];
    if (candidate === undefined) {
      throw new Error("Expected candidate");
    }

    expect(
      hasApplicableEnrichmentFields(candidate, createDefaultEnrichmentFields()),
    ).toBe(true);

    // Uncheck the only two available fields on candidate[1] (title and authors)
    expect(
      hasApplicableEnrichmentFields(candidate, {
        ...createDefaultEnrichmentFields(),
        title: false,
        authors: false,
      }),
    ).toBe(false);
  });

  test("getMetadataSourceLabel and formatBytes format labels cleanly", () => {
    expect(getMetadataSourceLabel("openlibrary")).toBe("Open Library");
    expect(getMetadataSourceLabel("googlebooks")).toBe("Google Books");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(1_572_864)).toBe("1.5 MB");
  });
});
