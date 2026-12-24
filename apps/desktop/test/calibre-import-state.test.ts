import { describe, expect, test } from "bun:test";
import type { CalibreImportPreview, CalibreImportResult } from "@folio/schema";
import {
  calibreImportReducer,
  canPreviewCalibre,
  canRunCalibreImport,
  createInitialCalibreImportState,
  formatCalibreImportResultSummary,
  formatCalibrePreviewSummary,
  getCalibreImportButtonLabel,
} from "../src/state/calibre-import-state";

function makePreview(
  overrides: Partial<CalibreImportPreview> = {},
): CalibreImportPreview {
  return {
    calibreDir: "/Users/example/Calibre Library",
    totalBooks: 12,
    totalFormats: 15,
    duplicateFormats: 2,
    newBooks: 10,
    tagsCount: 8,
    seriesCount: 3,
    sampleTitles: ["Dune", "The Left Hand of Darkness", "Neuromancer"],
    ...overrides,
  };
}

function makeResult(
  overrides: Partial<CalibreImportResult> = {},
): CalibreImportResult {
  return {
    imported: 10,
    skippedDuplicates: 2,
    failed: 0,
    errors: [],
    ...overrides,
  };
}

describe("calibre-import-state", () => {
  test("createInitialCalibreImportState returns closed clean state", () => {
    const state = createInitialCalibreImportState();
    expect(state).toEqual({
      open: false,
      calibreDir: "",
      previewing: false,
      preview: null,
      importing: false,
      result: null,
      error: null,
    });
    expect(canPreviewCalibre(state)).toBe(false);
    expect(canRunCalibreImport(state)).toBe(false);
    expect(getCalibreImportButtonLabel(state)).toBe("Import Library");
  });

  test("OPEN resets state and opens the modal", () => {
    let state = createInitialCalibreImportState();
    state = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/tmp/old",
    });
    state = calibreImportReducer(state, {
      type: "SET_ERROR",
      message: "old error",
    });

    const opened = calibreImportReducer(state, { type: "OPEN" });
    expect(opened).toEqual({
      open: true,
      calibreDir: "",
      previewing: false,
      preview: null,
      importing: false,
      result: null,
      error: null,
    });
  });

  test("SET_CALIBRE_DIR updates path and clears stale preview, result, and error", () => {
    let state = calibreImportReducer(createInitialCalibreImportState(), {
      type: "OPEN",
    });
    state = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Calibre Library",
    });
    state = calibreImportReducer(state, {
      type: "PREVIEW_SUCCEEDED",
      preview: makePreview(),
    });
    state = calibreImportReducer(state, {
      type: "IMPORT_SUCCEEDED",
      result: makeResult(),
    });

    // No-op when path is identical
    const same = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Calibre Library",
    });
    expect(same).toBe(state);

    // Changing path clears preview, result, previewing, and error
    const changed = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Other Calibre",
    });
    expect(changed.calibreDir).toBe("/Users/example/Other Calibre");
    expect(changed.preview).toBeNull();
    expect(changed.result).toBeNull();
    expect(changed.error).toBeNull();
    expect(changed.previewing).toBe(false);
    expect(canPreviewCalibre(changed)).toBe(true);
    expect(canRunCalibreImport(changed)).toBe(false);
  });

  test("preview lifecycle transitions (started -> succeeded / failed)", () => {
    let state = calibreImportReducer(createInitialCalibreImportState(), {
      type: "OPEN",
    });
    state = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Calibre Library",
    });

    const started = calibreImportReducer(state, { type: "PREVIEW_STARTED" });
    expect(started.previewing).toBe(true);
    expect(started.preview).toBeNull();
    expect(started.error).toBeNull();
    expect(canPreviewCalibre(started)).toBe(false);
    expect(canRunCalibreImport(started)).toBe(false);

    const preview = makePreview();
    const succeeded = calibreImportReducer(started, {
      type: "PREVIEW_SUCCEEDED",
      preview,
    });
    expect(succeeded.previewing).toBe(false);
    expect(succeeded.preview).toEqual(preview);
    expect(succeeded.error).toBeNull();
    expect(canPreviewCalibre(succeeded)).toBe(true);
    expect(canRunCalibreImport(succeeded)).toBe(true);
    expect(getCalibreImportButtonLabel(succeeded)).toBe("Import 10 Books");

    const failed = calibreImportReducer(started, {
      type: "PREVIEW_FAILED",
      message: "metadata.db not found",
    });
    expect(failed.previewing).toBe(false);
    expect(failed.preview).toBeNull();
    expect(failed.error).toBe("metadata.db not found");
  });

  test("import lifecycle transitions (started -> succeeded / failed)", () => {
    let state = calibreImportReducer(createInitialCalibreImportState(), {
      type: "OPEN",
    });
    state = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Calibre Library",
    });
    state = calibreImportReducer(state, {
      type: "PREVIEW_SUCCEEDED",
      preview: makePreview({ newBooks: 1 }),
    });
    expect(getCalibreImportButtonLabel(state)).toBe("Import 1 Book");

    const started = calibreImportReducer(state, { type: "IMPORT_STARTED" });
    expect(started.importing).toBe(true);
    expect(started.result).toBeNull();
    expect(started.error).toBeNull();
    expect(canPreviewCalibre(started)).toBe(false);
    expect(canRunCalibreImport(started)).toBe(false);
    expect(getCalibreImportButtonLabel(started)).toBe("Importing…");

    const result = makeResult({
      imported: 1,
      skippedDuplicates: 0,
      failed: 1,
      errors: [{ title: "Corrupt Book", message: "Missing format file" }],
    });
    const succeeded = calibreImportReducer(started, {
      type: "IMPORT_SUCCEEDED",
      result,
    });
    expect(succeeded.importing).toBe(false);
    expect(succeeded.result).toEqual(result);
    expect(succeeded.error).toBeNull();

    const failed = calibreImportReducer(started, {
      type: "IMPORT_FAILED",
      message: "Permission denied",
    });
    expect(failed.importing).toBe(false);
    expect(failed.error).toBe("Permission denied");
  });

  test("SET_CALIBRE_DIR is ignored while importing is true", () => {
    let state = calibreImportReducer(createInitialCalibreImportState(), {
      type: "OPEN",
    });
    state = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Calibre Library",
    });
    const preview = makePreview();
    state = calibreImportReducer(state, {
      type: "PREVIEW_SUCCEEDED",
      preview,
    });
    const importingState = calibreImportReducer(state, {
      type: "IMPORT_STARTED",
    });

    const afterAttempt = calibreImportReducer(importingState, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Other Calibre",
    });
    expect(afterAttempt).toBe(importingState);
    expect(afterAttempt.calibreDir).toBe("/Users/example/Calibre Library");
    expect(afterAttempt.preview).toEqual(preview);
    expect(afterAttempt.importing).toBe(true);
  });

  test("CLOSE resets all state cleanly", () => {
    let state = calibreImportReducer(createInitialCalibreImportState(), {
      type: "OPEN",
    });
    state = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Calibre Library",
    });
    state = calibreImportReducer(state, {
      type: "PREVIEW_SUCCEEDED",
      preview: makePreview(),
    });

    const closed = calibreImportReducer(state, { type: "CLOSE" });
    expect(closed).toEqual(createInitialCalibreImportState());
  });

  test("handles empty library and all-duplicate preview edge cases", () => {
    let state = calibreImportReducer(createInitialCalibreImportState(), {
      type: "OPEN",
    });
    state = calibreImportReducer(state, {
      type: "SET_CALIBRE_DIR",
      calibreDir: "/Users/example/Empty Calibre",
    });

    const emptyPreviewState = calibreImportReducer(state, {
      type: "PREVIEW_SUCCEEDED",
      preview: makePreview({
        totalBooks: 0,
        totalFormats: 0,
        duplicateFormats: 0,
        newBooks: 0,
        tagsCount: 0,
        seriesCount: 0,
        sampleTitles: [],
      }),
    });
    expect(canRunCalibreImport(emptyPreviewState)).toBe(false);

    const allDupesState = calibreImportReducer(state, {
      type: "PREVIEW_SUCCEEDED",
      preview: makePreview({
        totalBooks: 5,
        totalFormats: 5,
        duplicateFormats: 5,
        newBooks: 0,
      }),
    });
    expect(canRunCalibreImport(allDupesState)).toBe(true);
    expect(getCalibreImportButtonLabel(allDupesState)).toBe("Re-run Import");
  });

  test("formatCalibrePreviewSummary formats singular and plural counts", () => {
    expect(formatCalibrePreviewSummary(makePreview())).toBe(
      "12 books (15 formats) · 10 new · 2 duplicate formats · 8 tags · 3 series",
    );
    expect(
      formatCalibrePreviewSummary(
        makePreview({
          totalBooks: 1,
          totalFormats: 1,
          newBooks: 1,
          duplicateFormats: 1,
          tagsCount: 1,
          seriesCount: 1,
        }),
      ),
    ).toBe(
      "1 book (1 format) · 1 new · 1 duplicate format · 1 tag · 1 series",
    );
  });

  test("formatCalibreImportResultSummary formats imported, skipped, and failed counts", () => {
    expect(formatCalibreImportResultSummary(makeResult())).toBe(
      "Imported 10 books · Skipped 2 duplicates · 0 failed",
    );
    expect(
      formatCalibreImportResultSummary(
        makeResult({ imported: 1, skippedDuplicates: 1, failed: 2 }),
      ),
    ).toBe("Imported 1 book · Skipped 1 duplicate · 2 failed");
  });
});
