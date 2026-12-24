import { Schema } from "effect";
import {
  ApplyMetadataInput,
  UpdateBookInput,
  UpdateReadingProgressInput,
} from "./api";
import {
  Book,
  Collection,
  EpubSpineItem,
  EpubTocItem,
  Highlight,
  MetadataCandidate,
  NonNegativeInt,
  ReadingStatus,
  TransportPreference,
} from "./domain";

const NonEmptyTrimmedString = Schema.Trim.pipe(Schema.nonEmptyString());
export const PositiveInt = Schema.Int.pipe(Schema.positive());

export const McpEmptyInput = Schema.Struct({}).annotations({
  jsonSchema: {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
  },
});
export type McpEmptyInput = typeof McpEmptyInput.Type;

export const McpGetBookInput = Schema.Struct({
  bookId: PositiveInt,
});
export type McpGetBookInput = typeof McpGetBookInput.Type;

export const McpDeleteBookInput = Schema.Struct({
  bookId: PositiveInt,
});
export type McpDeleteBookInput = typeof McpDeleteBookInput.Type;

export const McpUpdateBookInput = Schema.Struct({
  bookId: PositiveInt,
  ...UpdateBookInput.fields,
});
export type McpUpdateBookInput = typeof McpUpdateBookInput.Type;

export const McpImportBookInput = Schema.Struct({
  filePath: NonEmptyTrimmedString,
  tags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  collectionIds: Schema.optionalWith(Schema.Array(PositiveInt), {
    exact: true,
  }),
});
export type McpImportBookInput = typeof McpImportBookInput.Type;

export const McpImportFolderInput = Schema.Struct({
  dirPath: NonEmptyTrimmedString,
  recursive: Schema.optionalWith(Schema.Boolean, {
    exact: true,
    default: () => false,
  }),
  dryRun: Schema.optionalWith(Schema.Boolean, {
    exact: true,
    default: () => false,
  }),
  tags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  collectionIds: Schema.optionalWith(Schema.Array(PositiveInt), {
    exact: true,
  }),
});
export type McpImportFolderInput = typeof McpImportFolderInput.Type;
export type McpImportFolderInputEncoded = typeof McpImportFolderInput.Encoded;

export const McpApplyMetadataInput = Schema.Struct({
  bookId: PositiveInt,
  ...ApplyMetadataInput.fields,
});
export type McpApplyMetadataInput = typeof McpApplyMetadataInput.Type;
export type McpApplyMetadataInputEncoded = typeof McpApplyMetadataInput.Encoded;

export const McpDeleteHighlightInput = Schema.Struct({
  highlightId: PositiveInt,
});
export type McpDeleteHighlightInput = typeof McpDeleteHighlightInput.Type;

export const McpDeleteHighlightOutput = Schema.Struct({
  deleted: Schema.Literal(true),
  highlightId: PositiveInt,
});
export type McpDeleteHighlightOutput = typeof McpDeleteHighlightOutput.Type;

export const McpUpdateReadingProgressInput = Schema.Struct({
  bookId: PositiveInt,
  ...UpdateReadingProgressInput.fields,
});
export type McpUpdateReadingProgressInput =
  typeof McpUpdateReadingProgressInput.Type;

export const ManageCollectionAction = Schema.Literal(
  "create",
  "rename",
  "delete",
  "add_books",
  "remove_books",
  "reorder_books",
);
export type ManageCollectionAction = typeof ManageCollectionAction.Type;

export const McpManageCollectionInput = Schema.Struct({
  action: ManageCollectionAction,
  collectionId: Schema.optionalWith(PositiveInt, { exact: true }),
  name: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  symbolName: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  bookIds: Schema.optionalWith(Schema.Array(PositiveInt), { exact: true }),
});
export type McpManageCollectionInput = typeof McpManageCollectionInput.Type;

export const SyncBookAction = Schema.Literal("sync", "unsync");
export type SyncBookAction = typeof SyncBookAction.Type;

export const McpSyncBookInput = Schema.Struct({
  bookId: PositiveInt,
  action: Schema.optionalWith(SyncBookAction, {
    exact: true,
    default: () => "sync",
  }),
  transport: Schema.optionalWith(TransportPreference, { exact: true }),
  format: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
});
export type McpSyncBookInput = typeof McpSyncBookInput.Type;
export type McpSyncBookInputEncoded = typeof McpSyncBookInput.Encoded;

export const McpListBooksOutput = Schema.Struct({
  books: Schema.Array(Book),
  count: NonNegativeInt,
});
export type McpListBooksOutput = typeof McpListBooksOutput.Type;

export const McpListCollectionsOutput = Schema.Struct({
  collections: Schema.Array(Collection),
  count: NonNegativeInt,
});
export type McpListCollectionsOutput = typeof McpListCollectionsOutput.Type;

export const McpSearchMetadataOutput = Schema.Struct({
  candidates: Schema.Array(MetadataCandidate),
  count: NonNegativeInt,
});
export type McpSearchMetadataOutput = typeof McpSearchMetadataOutput.Type;

export const McpListHighlightsOutput = Schema.Struct({
  highlights: Schema.Array(Highlight),
  count: NonNegativeInt,
});
export type McpListHighlightsOutput = typeof McpListHighlightsOutput.Type;

export const AuditBookSummary = Schema.Struct({
  id: PositiveInt,
  title: Schema.NonEmptyString,
  authors: Schema.Array(Schema.String),
  readingStatus: ReadingStatus,
});
export type AuditBookSummary = typeof AuditBookSummary.Type;

export const LibraryAuditReport = Schema.Struct({
  totalBooks: NonNegativeInt,
  totalHighlights: NonNegativeInt,
  missingCover: Schema.Array(AuditBookSummary),
  missingDescription: Schema.Array(AuditBookSummary),
  missingIsbn: Schema.Array(AuditBookSummary),
  missingTags: Schema.Array(AuditBookSummary),
  unsyncedReadingBooks: Schema.Array(AuditBookSummary),
  unlinkedHighlightsCount: NonNegativeInt,
  unlinkedHighlightIds: Schema.Array(PositiveInt),
});
export type LibraryAuditReport = typeof LibraryAuditReport.Type;

export const McpBatchUpdateBooksInput = Schema.Struct({
  bookIds: Schema.Array(PositiveInt).pipe(
    Schema.minItems(1),
    Schema.maxItems(100),
  ),
  ...UpdateBookInput.fields,
});
export type McpBatchUpdateBooksInput = typeof McpBatchUpdateBooksInput.Type;

export const BatchUpdateBookError = Schema.Struct({
  bookId: PositiveInt,
  error: Schema.NonEmptyString,
  message: Schema.String,
});
export type BatchUpdateBookError = typeof BatchUpdateBookError.Type;

export const McpBatchUpdateBooksOutput = Schema.Struct({
  updated: NonNegativeInt,
  failed: NonNegativeInt,
  books: Schema.Array(Book),
  errors: Schema.Array(BatchUpdateBookError),
});
export type McpBatchUpdateBooksOutput = typeof McpBatchUpdateBooksOutput.Type;

export const McpGetBookTocInput = Schema.Struct({
  bookId: PositiveInt,
});
export type McpGetBookTocInput = typeof McpGetBookTocInput.Type;

export const McpGetBookTocOutput = Schema.Struct({
  bookId: PositiveInt,
  title: Schema.NonEmptyString,
  opfDir: Schema.String,
  spine: Schema.Array(EpubSpineItem),
  toc: Schema.Array(EpubTocItem),
  totalChapters: NonNegativeInt,
});
export type McpGetBookTocOutput = typeof McpGetBookTocOutput.Type;

export const McpReadBookChapterInput = Schema.Struct({
  bookId: PositiveInt,
  chapterIndex: Schema.optionalWith(NonNegativeInt, { exact: true }),
  href: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  offset: Schema.optionalWith(NonNegativeInt, {
    exact: true,
    default: () => 0,
  }),
  maxChars: Schema.optionalWith(
    Schema.Int.pipe(
      Schema.greaterThanOrEqualTo(500),
      Schema.lessThanOrEqualTo(50000),
    ),
    {
      exact: true,
      default: () => 12000,
    },
  ),
});
export type McpReadBookChapterInput = typeof McpReadBookChapterInput.Type;
export type McpReadBookChapterInputEncoded =
  typeof McpReadBookChapterInput.Encoded;

export const McpReadBookChapterOutput = Schema.Struct({
  bookId: PositiveInt,
  chapterIndex: NonNegativeInt,
  totalChapters: NonNegativeInt,
  href: Schema.NonEmptyString,
  title: Schema.NullOr(Schema.String),
  text: Schema.String,
  offset: NonNegativeInt,
  totalChars: NonNegativeInt,
  truncated: Schema.Boolean,
  nextOffset: Schema.NullOr(NonNegativeInt),
});
export type McpReadBookChapterOutput = typeof McpReadBookChapterOutput.Type;
