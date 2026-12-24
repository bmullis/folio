import type { CalibreImportPreview, CalibreImportResult } from "@folio/schema";

export interface CalibreImportState {
  readonly open: boolean;
  readonly calibreDir: string;
  readonly previewing: boolean;
  readonly preview: CalibreImportPreview | null;
  readonly importing: boolean;
  readonly result: CalibreImportResult | null;
  readonly error: string | null;
}

export type CalibreImportAction =
  | { readonly type: "OPEN" }
  | { readonly type: "CLOSE" }
  | { readonly type: "SET_CALIBRE_DIR"; readonly calibreDir: string }
  | { readonly type: "PREVIEW_STARTED" }
  | {
      readonly type: "PREVIEW_SUCCEEDED";
      readonly preview: CalibreImportPreview;
    }
  | { readonly type: "PREVIEW_FAILED"; readonly message: string }
  | { readonly type: "IMPORT_STARTED" }
  | {
      readonly type: "IMPORT_SUCCEEDED";
      readonly result: CalibreImportResult;
    }
  | { readonly type: "IMPORT_FAILED"; readonly message: string }
  | { readonly type: "SET_ERROR"; readonly message: string };

export function createInitialCalibreImportState(): CalibreImportState {
  return {
    open: false,
    calibreDir: "",
    previewing: false,
    preview: null,
    importing: false,
    result: null,
    error: null,
  };
}

export function calibreImportReducer(
  state: CalibreImportState,
  action: CalibreImportAction,
): CalibreImportState {
  switch (action.type) {
    case "OPEN":
      return {
        ...createInitialCalibreImportState(),
        open: true,
      };
    case "CLOSE":
      return createInitialCalibreImportState();
    case "SET_CALIBRE_DIR":
      if (state.importing || action.calibreDir === state.calibreDir) {
        return state;
      }
      return {
        ...state,
        calibreDir: action.calibreDir,
        previewing: false,
        preview: null,
        result: null,
        error: null,
      };
    case "PREVIEW_STARTED":
      return {
        ...state,
        previewing: true,
        preview: null,
        result: null,
        error: null,
      };
    case "PREVIEW_SUCCEEDED":
      return {
        ...state,
        previewing: false,
        preview: action.preview,
        error: null,
      };
    case "PREVIEW_FAILED":
      return {
        ...state,
        previewing: false,
        preview: null,
        error: action.message,
      };
    case "IMPORT_STARTED":
      return {
        ...state,
        importing: true,
        result: null,
        error: null,
      };
    case "IMPORT_SUCCEEDED":
      return {
        ...state,
        importing: false,
        result: action.result,
        error: null,
      };
    case "IMPORT_FAILED":
      return {
        ...state,
        importing: false,
        error: action.message,
      };
    case "SET_ERROR":
      return {
        ...state,
        error: action.message,
      };
  }
}

export function canPreviewCalibre(state: CalibreImportState): boolean {
  return (
    !state.previewing &&
    !state.importing &&
    state.calibreDir.trim().length > 0
  );
}

export function canRunCalibreImport(state: CalibreImportState): boolean {
  return (
    !state.previewing &&
    !state.importing &&
    state.preview !== null &&
    state.preview.totalBooks > 0 &&
    state.calibreDir.trim().length > 0
  );
}

export function getCalibreImportButtonLabel(state: CalibreImportState): string {
  if (state.importing) {
    return "Importing…";
  }
  if (state.preview === null) {
    return "Import Library";
  }
  if (state.preview.newBooks === 0) {
    return "Re-run Import";
  }
  return `Import ${state.preview.newBooks} ${state.preview.newBooks === 1 ? "Book" : "Books"}`;
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatCalibrePreviewSummary(
  preview: CalibreImportPreview,
): string {
  return [
    `${pluralize(preview.totalBooks, "book", "books")} (${pluralize(preview.totalFormats, "format", "formats")})`,
    `${preview.newBooks} new`,
    pluralize(preview.duplicateFormats, "duplicate format", "duplicate formats"),
    pluralize(preview.tagsCount, "tag", "tags"),
    `${preview.seriesCount} series`,
  ].join(" · ");
}

export function formatCalibreImportResultSummary(
  result: CalibreImportResult,
): string {
  return [
    `Imported ${pluralize(result.imported, "book", "books")}`,
    `Skipped ${pluralize(result.skippedDuplicates, "duplicate", "duplicates")}`,
    `${result.failed} failed`,
  ].join(" · ");
}
