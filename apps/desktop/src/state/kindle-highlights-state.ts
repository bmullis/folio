import type {
  Book,
  DeviceProfile,
  Highlight,
  ImportClippingsResult,
  ListHighlightsQueryEncoded,
  ReaderMode,
  TransportPreference,
  UpdateDeviceProfileInput,
} from "@folio/schema";
import { ApiError, DaemonConnectionError } from "../client/folio-client";

export interface HighlightsState {
  readonly highlights: readonly Highlight[];
  readonly loading: boolean;
  readonly search: string;
  readonly bookIdFilter: number | null;
  readonly importing: boolean;
  readonly importResult: ImportClippingsResult | null;
  readonly error: string | null;
  readonly deletingIds: readonly number[];
}

export type HighlightsAction =
  | { readonly type: "LOAD_STARTED" }
  | { readonly type: "LOAD_SUCCEEDED"; readonly highlights: readonly Highlight[] }
  | { readonly type: "LOAD_FAILED"; readonly message: string }
  | { readonly type: "SET_SEARCH"; readonly search: string }
  | { readonly type: "SET_BOOK_FILTER"; readonly bookId: number | null }
  | { readonly type: "IMPORT_STARTED" }
  | { readonly type: "IMPORT_SUCCEEDED"; readonly result: ImportClippingsResult }
  | { readonly type: "IMPORT_FAILED"; readonly message: string }
  | { readonly type: "CLEAR_IMPORT_RESULT" }
  | { readonly type: "DELETE_STARTED"; readonly highlightId: number }
  | { readonly type: "DELETE_SUCCEEDED"; readonly highlightId: number }
  | {
      readonly type: "DELETE_FAILED";
      readonly highlightId: number;
      readonly message: string;
    };

export function createInitialHighlightsState(): HighlightsState {
  return {
    highlights: [],
    loading: false,
    search: "",
    bookIdFilter: null,
    importing: false,
    importResult: null,
    error: null,
    deletingIds: [],
  };
}

export function highlightsReducer(
  state: HighlightsState,
  action: HighlightsAction,
): HighlightsState {
  switch (action.type) {
    case "LOAD_STARTED":
      return {
        ...state,
        loading: true,
        error: null,
      };
    case "LOAD_SUCCEEDED":
      return {
        ...state,
        highlights: action.highlights,
        loading: false,
        error: null,
      };
    case "LOAD_FAILED":
      return {
        ...state,
        loading: false,
        error: action.message,
      };
    case "SET_SEARCH":
      return {
        ...state,
        search: action.search,
      };
    case "SET_BOOK_FILTER":
      return {
        ...state,
        bookIdFilter: action.bookId,
      };
    case "IMPORT_STARTED":
      return {
        ...state,
        importing: true,
        importResult: null,
        error: null,
      };
    case "IMPORT_SUCCEEDED":
      return {
        ...state,
        importing: false,
        importResult: action.result,
        error: null,
      };
    case "IMPORT_FAILED":
      return {
        ...state,
        importing: false,
        error: action.message,
      };
    case "CLEAR_IMPORT_RESULT":
      return {
        ...state,
        importResult: null,
      };
    case "DELETE_STARTED":
      return {
        ...state,
        deletingIds: state.deletingIds.includes(action.highlightId)
          ? state.deletingIds
          : [...state.deletingIds, action.highlightId],
        error: null,
      };
    case "DELETE_SUCCEEDED":
      return {
        ...state,
        highlights: state.highlights.filter((h) => h.id !== action.highlightId),
        deletingIds: state.deletingIds.filter((id) => id !== action.highlightId),
      };
    case "DELETE_FAILED":
      return {
        ...state,
        deletingIds: state.deletingIds.filter((id) => id !== action.highlightId),
        error: action.message,
      };
  }
}

export function buildListHighlightsQuery(
  state: Pick<HighlightsState, "search" | "bookIdFilter">,
): Partial<ListHighlightsQueryEncoded> {
  const query: {
    bookId?: number;
    search?: string;
  } = {};

  if (state.bookIdFilter !== null) {
    query.bookId = state.bookIdFilter;
  }

  const trimmed = state.search.trim();
  if (trimmed.length > 0) {
    query.search = trimmed;
  }

  return query;
}

export interface HighlightBookOption {
  readonly id: number;
  readonly title: string;
}

export function extractHighlightBookOptions(
  highlights: readonly Highlight[],
  books?: readonly Book[],
): readonly HighlightBookOption[] {
  const byId = new Map<number, string>();
  for (const h of highlights) {
    if (h.bookId !== null && !byId.has(h.bookId)) {
      byId.set(h.bookId, h.bookTitle);
    }
  }
  if (books !== undefined) {
    for (const book of books) {
      if (byId.has(book.id)) {
        byId.set(book.id, book.title);
      }
    }
  }
  return Array.from(byId.entries())
    .map(([id, title]) => ({ id, title }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export interface DeviceProfileDraft {
  readonly name: string;
  readonly transport: TransportPreference;
  readonly readerMode: ReaderMode;
  readonly usbMount: string;
  readonly sshHost: string;
  readonly sshPortText: string;
  readonly sshUser: string;
  readonly sshKeyPath: string;
  readonly remoteRoot: string;
}

export function createDeviceProfileDraft(
  profile: DeviceProfile,
): DeviceProfileDraft {
  return {
    name: profile.name,
    transport: profile.transport,
    readerMode: profile.readerMode,
    usbMount: profile.usbMount,
    sshHost: profile.sshHost ?? "",
    sshPortText: String(profile.sshPort),
    sshUser: profile.sshUser,
    sshKeyPath: profile.sshKeyPath ?? "",
    remoteRoot: profile.remoteRoot,
  };
}

export interface DeviceProfileDiffResult {
  readonly input: UpdateDeviceProfileInput;
  readonly hasChanges: boolean;
  readonly error: string | null;
}

function emptyToNull(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildUpdateDeviceProfileDiff(
  original: DeviceProfile,
  draft: DeviceProfileDraft,
): DeviceProfileDiffResult {
  const trimmedName = draft.name.trim();
  if (trimmedName.length === 0) {
    return {
      input: {},
      hasChanges: false,
      error: "Device name cannot be empty.",
    };
  }

  const trimmedPort = draft.sshPortText.trim();
  if (!/^\d+$/.test(trimmedPort)) {
    return {
      input: {},
      hasChanges: false,
      error: "SSH port must be an integer between 1 and 65535.",
    };
  }
  const parsedPort = Number.parseInt(trimmedPort, 10);
  if (!Number.isSafeInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    return {
      input: {},
      hasChanges: false,
      error: "SSH port must be an integer between 1 and 65535.",
    };
  }

  const trimmedUser = draft.sshUser.trim();
  if (trimmedUser.length === 0) {
    return {
      input: {},
      hasChanges: false,
      error: "SSH user cannot be empty.",
    };
  }

  const trimmedRemoteRoot = draft.remoteRoot.trim();
  if (trimmedRemoteRoot.length === 0) {
    return {
      input: {},
      hasChanges: false,
      error: "Remote root path cannot be empty.",
    };
  }

  const trimmedUsbMount = draft.usbMount.trim();
  const nextSshHost = emptyToNull(draft.sshHost);
  const nextSshKeyPath = emptyToNull(draft.sshKeyPath);

  const input: {
    name?: string;
    transport?: TransportPreference;
    readerMode?: ReaderMode;
    usbMount?: string;
    sshHost?: string | null;
    sshPort?: number;
    sshUser?: string;
    sshKeyPath?: string | null;
    remoteRoot?: string;
  } = {};

  if (trimmedName !== original.name) {
    input.name = trimmedName;
  }
  if (draft.transport !== original.transport) {
    input.transport = draft.transport;
  }
  if (draft.readerMode !== original.readerMode) {
    input.readerMode = draft.readerMode;
  }
  if (trimmedUsbMount !== original.usbMount) {
    input.usbMount = trimmedUsbMount;
  }
  if (nextSshHost !== original.sshHost) {
    input.sshHost = nextSshHost;
  }
  if (parsedPort !== original.sshPort) {
    input.sshPort = parsedPort;
  }
  if (trimmedUser !== original.sshUser) {
    input.sshUser = trimmedUser;
  }
  if (nextSshKeyPath !== original.sshKeyPath) {
    input.sshKeyPath = nextSshKeyPath;
  }
  if (trimmedRemoteRoot !== original.remoteRoot) {
    input.remoteRoot = trimmedRemoteRoot;
  }

  return {
    input,
    hasChanges: Object.keys(input).length > 0,
    error: null,
  };
}

export interface FormattedSyncError {
  readonly title: string;
  readonly message: string;
  readonly hint: string | null;
  readonly isCalibreMissing: boolean;
}

export function formatKindleSyncError(error: unknown): FormattedSyncError {
  if (error instanceof ApiError) {
    if (error.errorTag === "CalibreMissingError") {
      return {
        title: "Calibre Required for EPUB Conversion",
        message: error.message,
        hint: "Install Calibre via Homebrew (`brew install --cask calibre`) or calibre-ebook.com, or attach a Kindle-native format (AZW3, MOBI, KFX, or PDF).",
        isCalibreMissing: true,
      };
    }
    if (error.errorTag === "KindleTransportError") {
      return {
        title: "Kindle Not Reachable",
        message: error.message,
        hint: "Check your USB connection or SSH settings in Kindle Sync & Settings.",
        isCalibreMissing: false,
      };
    }
    return {
      title: "Kindle Sync Failed",
      message: error.message,
      hint: null,
      isCalibreMissing: false,
    };
  }

  if (error instanceof DaemonConnectionError) {
    return {
      title: "Daemon Disconnected",
      message: error.message,
      hint: null,
      isCalibreMissing: false,
    };
  }

  return {
    title: "Kindle Sync Failed",
    message: error instanceof Error ? error.message : String(error),
    hint: null,
    isCalibreMissing: false,
  };
}

export function formatImportClippingsSummary(
  result: ImportClippingsResult,
): string {
  const details = `${result.total} parsed, ${result.linked} linked to Books`;
  if (result.inserted === 0) {
    return `No new highlights (${details}).`;
  }
  const noun = result.inserted === 1 ? "highlight" : "highlights";
  return `Imported ${result.inserted} new ${noun} (${details}).`;
}

const highlightDateFormatter = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function formatHighlightDate(addedAt: string | null): string | null {
  if (addedAt === null) {
    return null;
  }
  const trimmed = addedAt.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) {
    return trimmed;
  }
  return highlightDateFormatter.format(new Date(timestamp));
}
