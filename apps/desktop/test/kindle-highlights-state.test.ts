import { describe, expect, test } from "bun:test";
import type { DeviceProfile, Highlight } from "@folio/schema";
import { ApiError, DaemonConnectionError } from "../src/client/folio-client";
import {
  buildListHighlightsQuery,
  buildUpdateDeviceProfileDiff,
  createDeviceProfileDraft,
  createInitialHighlightsState,
  extractHighlightBookOptions,
  formatHighlightDate,
  formatImportClippingsSummary,
  formatKindleSyncError,
  highlightsReducer,
} from "../src/state/kindle-highlights-state";

function makeHighlight(overrides: Partial<Highlight> = {}): Highlight {
  return {
    id: 1,
    bookId: 10,
    bookTitle: "Dune",
    author: "Frank Herbert",
    clippingType: "highlight",
    location: "100-104",
    page: "12",
    addedAt: "2026-01-05T10:00:00.000Z",
    content: "Fear is the mind-killer.",
    fingerprint: "fp-1",
    createdAt: "2026-01-05T10:01:00.000Z",
    ...overrides,
  };
}

function makeDeviceProfile(overrides: Partial<DeviceProfile> = {}): DeviceProfile {
  return {
    name: "Kindle Paperwhite",
    transport: "auto",
    readerMode: "stock",
    usbMount: "/Volumes/Kindle",
    sshHost: "kindle.local",
    sshPort: 22,
    sshUser: "root",
    sshKeyPath: "/Users/example/.ssh/id_ed25519",
    remoteRoot: "/mnt/us/documents",
    ...overrides,
  };
}

describe("highlightsReducer & buildListHighlightsQuery", () => {
  test("manages load, search, book filter, import, and delete transitions", () => {
    let state = createInitialHighlightsState();
    expect(state.highlights).toEqual([]);
    expect(state.loading).toBe(false);
    expect(state.search).toBe("");
    expect(state.bookIdFilter).toBeNull();

    state = highlightsReducer(state, { type: "LOAD_STARTED" });
    expect(state.loading).toBe(true);
    expect(state.error).toBeNull();

    const h1 = makeHighlight({ id: 1 });
    const h2 = makeHighlight({ id: 2, bookId: null, bookTitle: "Other" });
    state = highlightsReducer(state, {
      type: "LOAD_SUCCEEDED",
      highlights: [h1, h2],
    });
    expect(state.loading).toBe(false);
    expect(state.highlights).toHaveLength(2);

    state = highlightsReducer(state, { type: "SET_SEARCH", search: "mind-killer" });
    state = highlightsReducer(state, { type: "SET_BOOK_FILTER", bookId: 10 });
    expect(state.search).toBe("mind-killer");
    expect(state.bookIdFilter).toBe(10);

    state = highlightsReducer(state, { type: "IMPORT_STARTED" });
    expect(state.importing).toBe(true);
    expect(state.importResult).toBeNull();

    state = highlightsReducer(state, {
      type: "IMPORT_SUCCEEDED",
      result: { inserted: 2, total: 5, linked: 2 },
    });
    expect(state.importing).toBe(false);
    expect(state.importResult).toEqual({ inserted: 2, total: 5, linked: 2 });

    state = highlightsReducer(state, { type: "DELETE_STARTED", highlightId: 1 });
    expect(state.deletingIds).toEqual([1]);

    state = highlightsReducer(state, { type: "DELETE_SUCCEEDED", highlightId: 1 });
    expect(state.deletingIds).toEqual([]);
    expect(state.highlights.map((h) => h.id)).toEqual([2]);
  });

  test("buildListHighlightsQuery omits empty search and null bookIdFilter", () => {
    expect(
      buildListHighlightsQuery({ search: "   ", bookIdFilter: null }),
    ).toEqual({});

    expect(
      buildListHighlightsQuery({ search: "  dune ", bookIdFilter: 10 }),
    ).toEqual({
      search: "dune",
      bookId: 10,
    });
  });

  test("extractHighlightBookOptions returns deduplicated sorted linked book options", () => {
    const highlights = [
      makeHighlight({ id: 1, bookId: 20, bookTitle: "The Dispossessed" }),
      makeHighlight({ id: 2, bookId: 10, bookTitle: "Dune" }),
      makeHighlight({ id: 3, bookId: 10, bookTitle: "Dune" }),
      makeHighlight({ id: 4, bookId: null, bookTitle: "Unlinked Book" }),
    ];

    expect(extractHighlightBookOptions(highlights)).toEqual([
      { id: 10, title: "Dune" },
      { id: 20, title: "The Dispossessed" },
    ]);
  });
});

describe("DeviceProfile draft & validation", () => {
  test("createDeviceProfileDraft initializes cleanly and detects no changes when unmodified", () => {
    const profile = makeDeviceProfile();
    const draft = createDeviceProfileDraft(profile);

    expect(draft).toEqual({
      name: "Kindle Paperwhite",
      transport: "auto",
      readerMode: "stock",
      usbMount: "/Volumes/Kindle",
      sshHost: "kindle.local",
      sshPortText: "22",
      sshUser: "root",
      sshKeyPath: "/Users/example/.ssh/id_ed25519",
      remoteRoot: "/mnt/us/documents",
    });

    const diff = buildUpdateDeviceProfileDiff(profile, draft);
    expect(diff.error).toBeNull();
    expect(diff.hasChanges).toBe(false);
    expect(diff.input).toEqual({});
  });

  test("buildUpdateDeviceProfileDiff returns only changed fields and nulls cleared optional SSH fields", () => {
    const profile = makeDeviceProfile();
    const draft = {
      ...createDeviceProfileDraft(profile),
      name: "  Oasis  ",
      transport: "ssh" as const,
      sshHost: "   ",
      sshPortText: "2222",
      sshKeyPath: "",
    };

    const diff = buildUpdateDeviceProfileDiff(profile, draft);
    expect(diff.error).toBeNull();
    expect(diff.hasChanges).toBe(true);
    expect(diff.input).toEqual({
      name: "Oasis",
      transport: "ssh",
      sshHost: null,
      sshPort: 2222,
      sshKeyPath: null,
    });
  });

  test("buildUpdateDeviceProfileDiff validates required fields and SSH port range", () => {
    const profile = makeDeviceProfile();
    const baseDraft = createDeviceProfileDraft(profile);

    expect(
      buildUpdateDeviceProfileDiff(profile, { ...baseDraft, name: "   " }).error,
    ).toContain("Device name");

    expect(
      buildUpdateDeviceProfileDiff(profile, { ...baseDraft, sshPortText: "0" })
        .error,
    ).toContain("SSH port");

    expect(
      buildUpdateDeviceProfileDiff(profile, {
        ...baseDraft,
        sshPortText: "70000",
      }).error,
    ).toContain("SSH port");

    expect(
      buildUpdateDeviceProfileDiff(profile, {
        ...baseDraft,
        sshPortText: "22.5",
      }).error,
    ).toContain("SSH port");

    expect(
      buildUpdateDeviceProfileDiff(profile, { ...baseDraft, sshUser: "  " })
        .error,
    ).toContain("SSH user");

    expect(
      buildUpdateDeviceProfileDiff(profile, { ...baseDraft, remoteRoot: "" })
        .error,
    ).toContain("Remote root");
  });
});

describe("formatKindleSyncError & formatImportClippingsSummary", () => {
  test("detects CalibreMissingError and returns actionable Homebrew/Calibre guidance", () => {
    const err = new ApiError(
      422,
      "CalibreMissingError",
      "ebook-convert is not installed.",
    );
    const formatted = formatKindleSyncError(err);

    expect(formatted.isCalibreMissing).toBe(true);
    expect(formatted.title).toContain("Calibre");
    expect(formatted.message).toBe("ebook-convert is not installed.");
    expect(formatted.hint).toContain("brew install --cask calibre");
  });

  test("formats KindleTransportError and DaemonConnectionError clearly", () => {
    const transportErr = formatKindleSyncError(
      new ApiError(502, "KindleTransportError", "USB mount not found"),
    );
    expect(transportErr.isCalibreMissing).toBe(false);
    expect(transportErr.title).toContain("Kindle");
    expect(transportErr.hint).toContain("Kindle Sync");

    const connErr = formatKindleSyncError(
      new DaemonConnectionError("http://127.0.0.1:4747"),
    );
    expect(connErr.isCalibreMissing).toBe(false);
    expect(connErr.title).toContain("Daemon");
  });

  test("formats import clippings summary cleanly", () => {
    expect(
      formatImportClippingsSummary({ inserted: 1, total: 1, linked: 1 }),
    ).toBe("Imported 1 new highlight (1 parsed, 1 linked to Books).");
    expect(
      formatImportClippingsSummary({ inserted: 0, total: 12, linked: 8 }),
    ).toBe("No new highlights (12 parsed, 8 linked to Books).");
    expect(
      formatImportClippingsSummary({ inserted: 4, total: 10, linked: 3 }),
    ).toBe("Imported 4 new highlights (10 parsed, 3 linked to Books).");
  });
});

describe("formatHighlightDate", () => {
  test("formats valid ISO timestamps into human-friendly UTC dates", () => {
    expect(formatHighlightDate("2026-01-11T04:15:00.000Z")).toBe(
      "Jan 11, 2026",
    );
    expect(formatHighlightDate("  2025-07-04T18:30:00.000Z  ")).toBe(
      "Jul 4, 2025",
    );
  });

  test("formats valid non-ISO date strings cleanly", () => {
    expect(formatHighlightDate("January 11, 2026 12:00:00 PM UTC")).toBe(
      "Jan 11, 2026",
    );
  });

  test("returns null for null, empty, or whitespace-only inputs", () => {
    expect(formatHighlightDate(null)).toBeNull();
    expect(formatHighlightDate("")).toBeNull();
    expect(formatHighlightDate("   \t\n  ")).toBeNull();
  });

  test("falls back gracefully to the raw trimmed string when unparseable", () => {
    expect(formatHighlightDate("  not-a-date  ")).toBe("not-a-date");
    expect(formatHighlightDate("Unknown date")).toBe("Unknown date");
  });
});
