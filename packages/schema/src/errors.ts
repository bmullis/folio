import { Schema } from "effect";
import { MetadataSource, TransportPreference } from "./domain";

export class BookNotFoundError extends Schema.TaggedError<BookNotFoundError>()(
  "BookNotFoundError",
  {
    bookId: Schema.Int,
    message: Schema.String,
  },
) {}

export class CollectionNotFoundError extends Schema.TaggedError<CollectionNotFoundError>()(
  "CollectionNotFoundError",
  {
    collectionId: Schema.Int,
    message: Schema.String,
  },
) {}

export class HighlightNotFoundError extends Schema.TaggedError<HighlightNotFoundError>()(
  "HighlightNotFoundError",
  {
    highlightId: Schema.Int,
    message: Schema.String,
  },
) {}

export class ValidationError extends Schema.TaggedError<ValidationError>()(
  "ValidationError",
  {
    message: Schema.String,
    field: Schema.optionalWith(Schema.String, { exact: true }),
  },
) {}

export class StorageError extends Schema.TaggedError<StorageError>()(
  "StorageError",
  {
    message: Schema.String,
    path: Schema.optionalWith(Schema.String, { exact: true }),
  },
) {}

export class CalibreMissingError extends Schema.TaggedError<CalibreMissingError>()(
  "CalibreMissingError",
  {
    message: Schema.String,
    searchedPaths: Schema.optionalWith(Schema.Array(Schema.String), {
      exact: true,
    }),
  },
) {}

export class ConversionError extends Schema.TaggedError<ConversionError>()(
  "ConversionError",
  {
    message: Schema.String,
    sourceFormat: Schema.NonEmptyString,
    targetFormat: Schema.NonEmptyString,
  },
) {}

export class MetadataFetchError extends Schema.TaggedError<MetadataFetchError>()(
  "MetadataFetchError",
  {
    message: Schema.String,
    provider: Schema.optionalWith(MetadataSource, { exact: true }),
  },
) {}

export class KindleTransportError extends Schema.TaggedError<KindleTransportError>()(
  "KindleTransportError",
  {
    message: Schema.String,
    transport: Schema.optionalWith(TransportPreference, { exact: true }),
  },
) {}

export class DatabaseError extends Schema.TaggedError<DatabaseError>()(
  "DatabaseError",
  {
    message: Schema.String,
    operation: Schema.optionalWith(Schema.String, { exact: true }),
  },
) {}

export const FolioError = Schema.Union(
  BookNotFoundError,
  CollectionNotFoundError,
  HighlightNotFoundError,
  ValidationError,
  StorageError,
  CalibreMissingError,
  ConversionError,
  MetadataFetchError,
  KindleTransportError,
  DatabaseError,
);
export type FolioError = typeof FolioError.Type;
