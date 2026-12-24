import { Schema } from "effect";
import {
  Book,
  Collection,
  Highlight,
  MetadataCandidate,
  NonNegativeInt,
  Rating,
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

export const McpUpdateBookInput = Schema.Struct({
  bookId: PositiveInt,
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
  collectionIds: Schema.optionalWith(Schema.Array(PositiveInt), {
    exact: true,
  }),
});
export type McpUpdateBookInput = typeof McpUpdateBookInput.Type;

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
