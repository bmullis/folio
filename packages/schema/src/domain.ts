import { Schema } from "effect";

export const ReadingStatus = Schema.Literal("unread", "reading", "finished");
export type ReadingStatus = typeof ReadingStatus.Type;

export const ClippingType = Schema.Literal("highlight", "note", "bookmark");
export type ClippingType = typeof ClippingType.Type;

export const MetadataSource = Schema.Literal("openlibrary", "googlebooks");
export type MetadataSource = typeof MetadataSource.Type;

export const TransportPreference = Schema.Literal("auto", "ssh", "usb");
export type TransportPreference = typeof TransportPreference.Type;

export const ActiveTransport = Schema.Literal("usb", "ssh");
export type ActiveTransport = typeof ActiveTransport.Type;

export const ReaderMode = Schema.Literal("stock", "koreader");
export type ReaderMode = typeof ReaderMode.Type;

export const NonNegativeInt = Schema.Int.pipe(Schema.nonNegative());
export const Rating = Schema.Int.pipe(Schema.between(0, 5));
export const PortNumber = Schema.Int.pipe(Schema.between(1, 65535));
export const ProgressPercent = Schema.Finite.pipe(Schema.between(0, 100));

export const ReadingProgress = Schema.Struct({
  bookId: Schema.Int,
  format: Schema.NonEmptyString,
  locator: Schema.NonEmptyString,
  percent: ProgressPercent,
  updatedAt: Schema.String,
});
export type ReadingProgress = typeof ReadingProgress.Type;

export const EpubSpineItem = Schema.Struct({
  id: Schema.NonEmptyString,
  href: Schema.NonEmptyString,
  mediaType: Schema.NonEmptyString,
});
export type EpubSpineItem = typeof EpubSpineItem.Type;

export const EpubTocItem = Schema.Struct({
  label: Schema.NonEmptyString,
  href: Schema.NonEmptyString,
});
export type EpubTocItem = typeof EpubTocItem.Type;

export const EpubManifest = Schema.Struct({
  bookId: Schema.Int,
  title: Schema.NonEmptyString,
  opfDir: Schema.String,
  spine: Schema.Array(EpubSpineItem),
  toc: Schema.Array(EpubTocItem),
});
export type EpubManifest = typeof EpubManifest.Type;

export const BookFormat = Schema.Struct({
  id: Schema.Int,
  bookId: Schema.Int,
  format: Schema.NonEmptyString,
  filePath: Schema.NonEmptyString,
  sizeBytes: NonNegativeInt,
  sha256: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
});
export type BookFormat = typeof BookFormat.Type;

export const Book = Schema.Struct({
  id: Schema.Int,
  title: Schema.NonEmptyString,
  sortTitle: Schema.String,
  authors: Schema.Array(Schema.String),
  series: Schema.NullOr(Schema.String),
  seriesIndex: Schema.NullOr(Schema.Number),
  description: Schema.NullOr(Schema.String),
  publisher: Schema.NullOr(Schema.String),
  publishedDate: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  isbn: Schema.NullOr(Schema.String),
  rating: Schema.NullOr(Rating),
  readingStatus: ReadingStatus,
  coverPath: Schema.NullOr(Schema.String),
  hasCover: Schema.Boolean,
  tags: Schema.Array(Schema.String),
  collectionIds: Schema.Array(Schema.Int),
  collectionNames: Schema.Array(Schema.String),
  formats: Schema.Array(BookFormat),
  syncedToKindle: Schema.Boolean,
  kindleRemotePath: Schema.NullOr(Schema.String),
  readingProgress: Schema.optionalWith(Schema.NullOr(ReadingProgress), {
    exact: true,
  }),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Book = typeof Book.Type;

export const Collection = Schema.Struct({
  id: Schema.Int,
  name: Schema.NonEmptyString,
  symbolName: Schema.NonEmptyString,
  bookCount: NonNegativeInt,
  bookIds: Schema.Array(Schema.Int),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Collection = typeof Collection.Type;

export const Highlight = Schema.Struct({
  id: Schema.Int,
  bookId: Schema.NullOr(Schema.Int),
  bookTitle: Schema.NonEmptyString,
  author: Schema.NullOr(Schema.String),
  clippingType: ClippingType,
  location: Schema.NullOr(Schema.String),
  page: Schema.NullOr(Schema.String),
  addedAt: Schema.NullOr(Schema.String),
  content: Schema.NonEmptyString,
  fingerprint: Schema.NonEmptyString,
  createdAt: Schema.String,
});
export type Highlight = typeof Highlight.Type;

export const CollectionFacet = Schema.Struct({
  id: Schema.Int,
  name: Schema.NonEmptyString,
  symbolName: Schema.NonEmptyString,
  bookCount: NonNegativeInt,
});
export type CollectionFacet = typeof CollectionFacet.Type;

export const CountFacet = Schema.Struct({
  name: Schema.NonEmptyString,
  count: NonNegativeInt,
});
export type CountFacet = typeof CountFacet.Type;

export const LibraryFacets = Schema.Struct({
  totalBooks: NonNegativeInt,
  readingCount: NonNegativeInt,
  unreadCount: NonNegativeInt,
  finishedCount: NonNegativeInt,
  syncedCount: NonNegativeInt,
  highlightsCount: NonNegativeInt,
  collections: Schema.Array(CollectionFacet),
  authors: Schema.Array(CountFacet),
  series: Schema.Array(CountFacet),
  tags: Schema.Array(CountFacet),
});
export type LibraryFacets = typeof LibraryFacets.Type;

export const MetadataCandidate = Schema.Struct({
  source: MetadataSource,
  title: Schema.NonEmptyString,
  authors: Schema.Array(Schema.String),
  publisher: Schema.optionalWith(Schema.String, { exact: true }),
  publishedDate: Schema.optionalWith(Schema.String, { exact: true }),
  description: Schema.optionalWith(Schema.String, { exact: true }),
  isbn: Schema.optionalWith(Schema.String, { exact: true }),
  tags: Schema.Array(Schema.String),
  coverUrl: Schema.optionalWith(Schema.String, { exact: true }),
});
export type MetadataCandidate = typeof MetadataCandidate.Type;

export const DeviceProfile = Schema.Struct({
  name: Schema.NonEmptyString,
  transport: TransportPreference,
  readerMode: ReaderMode,
  usbMount: Schema.String,
  sshHost: Schema.NullOr(Schema.String),
  sshPort: PortNumber,
  sshUser: Schema.NonEmptyString,
  sshKeyPath: Schema.NullOr(Schema.String),
  remoteRoot: Schema.NonEmptyString,
  updatedAt: Schema.optionalWith(Schema.String, { exact: true }),
});
export type DeviceProfile = typeof DeviceProfile.Type;

export const DeviceSync = Schema.Struct({
  bookId: Schema.Int,
  deviceName: Schema.NonEmptyString,
  remotePath: Schema.NonEmptyString,
  format: Schema.NonEmptyString,
  syncedAt: Schema.String,
});
export type DeviceSync = typeof DeviceSync.Type;

export const SyncStatus = Schema.Struct({
  connected: Schema.Boolean,
  activeTransport: Schema.NullOr(ActiveTransport),
  usbAvailable: Schema.Boolean,
  sshAvailable: Schema.Boolean,
  deviceName: Schema.String,
  syncedCount: NonNegativeInt,
  calibreAvailable: Schema.Boolean,
  message: Schema.optionalWith(Schema.String, { exact: true }),
});
export type SyncStatus = typeof SyncStatus.Type;
