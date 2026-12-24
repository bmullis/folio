import { Schema } from "effect";
import {
  Book,
  NonNegativeInt,
  PortNumber,
  ProgressPercent,
  Rating,
  ReaderMode,
  ReadingStatus,
  TransportPreference,
} from "./domain";

const NonEmptyTrimmedString = Schema.Trim.pipe(Schema.nonEmptyString());

export const BookSortField = Schema.Literal(
  "title",
  "authors",
  "created_at",
  "updated_at",
  "rating",
  "series",
);
export type BookSortField = typeof BookSortField.Type;

export const SortDirection = Schema.Literal("asc", "desc");
export type SortDirection = typeof SortDirection.Type;

export const ListBooksQuery = Schema.Struct({
  search: Schema.optionalWith(Schema.String, { exact: true }),
  collectionId: Schema.optionalWith(Schema.Int, { exact: true }),
  tag: Schema.optionalWith(Schema.String, { exact: true }),
  author: Schema.optionalWith(Schema.String, { exact: true }),
  series: Schema.optionalWith(Schema.String, { exact: true }),
  status: Schema.optionalWith(ReadingStatus, { exact: true }),
  syncedOnly: Schema.optionalWith(Schema.Boolean, { exact: true }),
  sortBy: Schema.optionalWith(BookSortField, {
    exact: true,
    default: () => "updated_at",
  }),
  sortDir: Schema.optionalWith(SortDirection, {
    exact: true,
    default: () => "desc",
  }),
  limit: Schema.optionalWith(Schema.Int.pipe(Schema.between(1, 2000)), {
    exact: true,
    default: () => 500,
  }),
  offset: Schema.optionalWith(NonNegativeInt, {
    exact: true,
    default: () => 0,
  }),
});
export type ListBooksQuery = typeof ListBooksQuery.Type;
export type ListBooksQueryEncoded = typeof ListBooksQuery.Encoded;

export const CreateBookInput = Schema.Struct({
  title: NonEmptyTrimmedString,
  authors: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  series: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  seriesIndex: Schema.optionalWith(Schema.NullOr(Schema.Number), {
    exact: true,
  }),
  description: Schema.optionalWith(Schema.NullOr(Schema.String), {
    exact: true,
  }),
  publisher: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  publishedDate: Schema.optionalWith(Schema.NullOr(Schema.String), {
    exact: true,
  }),
  language: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  isbn: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  rating: Schema.optionalWith(Schema.NullOr(Rating), { exact: true }),
  readingStatus: Schema.optionalWith(ReadingStatus, {
    exact: true,
    default: () => "unread",
  }),
  coverPath: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  tags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  collectionIds: Schema.optionalWith(Schema.Array(Schema.Int), { exact: true }),
});
export type CreateBookInput = typeof CreateBookInput.Type;
export type CreateBookInputEncoded = typeof CreateBookInput.Encoded;

export const UpdateBookInput = Schema.Struct({
  title: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  authors: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  series: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  seriesIndex: Schema.optionalWith(Schema.NullOr(Schema.Number), {
    exact: true,
  }),
  description: Schema.optionalWith(Schema.NullOr(Schema.String), {
    exact: true,
  }),
  publisher: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  publishedDate: Schema.optionalWith(Schema.NullOr(Schema.String), {
    exact: true,
  }),
  language: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  isbn: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  rating: Schema.optionalWith(Schema.NullOr(Rating), { exact: true }),
  readingStatus: Schema.optionalWith(ReadingStatus, { exact: true }),
  coverPath: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  tags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  addTags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  removeTags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  collectionIds: Schema.optionalWith(Schema.Array(Schema.Int), { exact: true }),
});
export type UpdateBookInput = typeof UpdateBookInput.Type;

export const UpdateReadingProgressInput = Schema.Struct({
  format: NonEmptyTrimmedString,
  locator: NonEmptyTrimmedString,
  percent: ProgressPercent,
});
export type UpdateReadingProgressInput = typeof UpdateReadingProgressInput.Type;

export const ImportBookInput = Schema.Struct({
  filePath: NonEmptyTrimmedString,
  collectionIds: Schema.optionalWith(Schema.Array(Schema.Int), { exact: true }),
  tags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
});
export type ImportBookInput = typeof ImportBookInput.Type;

export const ImportBookResponse = Schema.Struct({
  book: Book,
  deduplicated: Schema.Boolean,
});
export type ImportBookResponse = typeof ImportBookResponse.Type;

export const ImportFolderFileStatus = Schema.Literal(
  "imported",
  "would_import",
  "skipped_duplicate",
  "failed",
);
export type ImportFolderFileStatus = typeof ImportFolderFileStatus.Type;

export const ImportFolderFileOutcome = Schema.Struct({
  filePath: Schema.NonEmptyString,
  format: Schema.NonEmptyString,
  status: ImportFolderFileStatus,
  bookId: Schema.optionalWith(Schema.Int, { exact: true }),
  title: Schema.optionalWith(Schema.String, { exact: true }),
  error: Schema.optionalWith(Schema.String, { exact: true }),
});
export type ImportFolderFileOutcome = typeof ImportFolderFileOutcome.Type;

export const ImportFolderResult = Schema.Struct({
  dirPath: Schema.NonEmptyString,
  dryRun: Schema.Boolean,
  scanned: NonNegativeInt,
  imported: NonNegativeInt,
  skippedDuplicates: NonNegativeInt,
  failed: NonNegativeInt,
  files: Schema.Array(ImportFolderFileOutcome),
});
export type ImportFolderResult = typeof ImportFolderResult.Type;

export const CreateCollectionInput = Schema.Struct({
  name: NonEmptyTrimmedString,
  symbolName: Schema.optionalWith(NonEmptyTrimmedString, {
    exact: true,
    default: () => "folder",
  }),
});
export type CreateCollectionInput = typeof CreateCollectionInput.Type;
export type CreateCollectionInputEncoded = typeof CreateCollectionInput.Encoded;

export const UpdateCollectionInput = Schema.Struct({
  name: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  symbolName: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
});
export type UpdateCollectionInput = typeof UpdateCollectionInput.Type;

export const CollectionBooksInput = Schema.Struct({
  bookIds: Schema.Array(Schema.Int),
});
export type CollectionBooksInput = typeof CollectionBooksInput.Type;

export const MetadataSearchQuery = Schema.Struct({
  title: Schema.optionalWith(Schema.String, { exact: true }),
  author: Schema.optionalWith(Schema.String, { exact: true }),
  isbn: Schema.optionalWith(Schema.String, { exact: true }),
  limit: Schema.optionalWith(Schema.Int.pipe(Schema.between(1, 25)), {
    exact: true,
    default: () => 6,
  }),
});
export type MetadataSearchQuery = typeof MetadataSearchQuery.Type;
export type MetadataSearchQueryEncoded = typeof MetadataSearchQuery.Encoded;

export const ApplyMetadataInput = Schema.Struct({
  title: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  authors: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  series: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  seriesIndex: Schema.optionalWith(Schema.NullOr(Schema.Number), {
    exact: true,
  }),
  description: Schema.optionalWith(Schema.NullOr(Schema.String), {
    exact: true,
  }),
  publisher: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  publishedDate: Schema.optionalWith(Schema.NullOr(Schema.String), {
    exact: true,
  }),
  language: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  isbn: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  tags: Schema.optionalWith(Schema.Array(Schema.String), { exact: true }),
  coverUrl: Schema.optionalWith(Schema.String, { exact: true }),
  downloadCover: Schema.optionalWith(Schema.Boolean, {
    exact: true,
    default: () => true,
  }),
});
export type ApplyMetadataInput = typeof ApplyMetadataInput.Type;
export type ApplyMetadataInputEncoded = typeof ApplyMetadataInput.Encoded;

export const UpdateDeviceProfileInput = Schema.Struct({
  name: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  transport: Schema.optionalWith(TransportPreference, { exact: true }),
  readerMode: Schema.optionalWith(ReaderMode, { exact: true }),
  usbMount: Schema.optionalWith(Schema.String, { exact: true }),
  sshHost: Schema.optionalWith(Schema.NullOr(Schema.String), { exact: true }),
  sshPort: Schema.optionalWith(PortNumber, { exact: true }),
  sshUser: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
  sshKeyPath: Schema.optionalWith(Schema.NullOr(Schema.String), {
    exact: true,
  }),
  remoteRoot: Schema.optionalWith(NonEmptyTrimmedString, { exact: true }),
});
export type UpdateDeviceProfileInput = typeof UpdateDeviceProfileInput.Type;

export const SyncBookInput = Schema.Struct({
  transport: Schema.optionalWith(TransportPreference, { exact: true }),
  format: Schema.optionalWith(Schema.NonEmptyString, { exact: true }),
});
export type SyncBookInput = typeof SyncBookInput.Type;

export const ListHighlightsQuery = Schema.Struct({
  bookId: Schema.optionalWith(Schema.Int, { exact: true }),
  search: Schema.optionalWith(Schema.String, { exact: true }),
  limit: Schema.optionalWith(Schema.Int.pipe(Schema.between(1, 2000)), {
    exact: true,
    default: () => 500,
  }),
});
export type ListHighlightsQuery = typeof ListHighlightsQuery.Type;
export type ListHighlightsQueryEncoded = typeof ListHighlightsQuery.Encoded;

export const ClippingsImportSource = Schema.Literal("device", "text");
export type ClippingsImportSource = typeof ClippingsImportSource.Type;

export const ImportClippingsInput = Schema.Struct({
  source: Schema.optionalWith(ClippingsImportSource, {
    exact: true,
    default: () => "text",
  }),
  rawText: Schema.optionalWith(Schema.String, { exact: true }),
});
export type ImportClippingsInput = typeof ImportClippingsInput.Type;
export type ImportClippingsInputEncoded = typeof ImportClippingsInput.Encoded;

export const ImportClippingsResult = Schema.Struct({
  inserted: NonNegativeInt,
  total: NonNegativeInt,
  linked: NonNegativeInt,
});
export type ImportClippingsResult = typeof ImportClippingsResult.Type;

export const CalibreImportRequest = Schema.Struct({
  calibreDir: NonEmptyTrimmedString,
});
export type CalibreImportRequest = typeof CalibreImportRequest.Type;

export const CalibreImportPreview = Schema.Struct({
  calibreDir: Schema.NonEmptyString,
  totalBooks: NonNegativeInt,
  totalFormats: NonNegativeInt,
  duplicateFormats: NonNegativeInt,
  newBooks: NonNegativeInt,
  tagsCount: NonNegativeInt,
  seriesCount: NonNegativeInt,
  sampleTitles: Schema.Array(Schema.String),
});
export type CalibreImportPreview = typeof CalibreImportPreview.Type;

export const CalibreImportItemError = Schema.Struct({
  title: Schema.String,
  message: Schema.String,
});
export type CalibreImportItemError = typeof CalibreImportItemError.Type;

export const CalibreImportResult = Schema.Struct({
  imported: NonNegativeInt,
  skippedDuplicates: NonNegativeInt,
  failed: NonNegativeInt,
  errors: Schema.Array(CalibreImportItemError),
});
export type CalibreImportResult = typeof CalibreImportResult.Type;

export const HealthResponse = Schema.Struct({
  ok: Schema.Boolean,
  service: Schema.Literal("folio-daemon"),
  version: Schema.NonEmptyString,
  dataDir: Schema.NonEmptyString,
  bookCount: NonNegativeInt,
  calibreAvailable: Schema.Boolean,
});
export type HealthResponse = typeof HealthResponse.Type;

export const ErrorResponse = Schema.Struct({
  error: Schema.NonEmptyString,
  message: Schema.String,
  details: Schema.optionalWith(Schema.Unknown, { exact: true }),
});
export type ErrorResponse = typeof ErrorResponse.Type;
