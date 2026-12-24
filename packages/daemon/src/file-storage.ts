import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Context, Effect, Layer } from "effect";
import { StorageError } from "@folio/schema";

export interface FileStorageConfig {
  readonly booksDir: string;
  readonly coversDir: string;
}

export interface StoredBookFormat {
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface CoverData {
  readonly bytes: Uint8Array;
  readonly contentType: string;
}

export interface BookFormatFileData {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface StoreBookFormatParams {
  readonly bookId: number;
  readonly title: string;
  readonly extension: string;
  readonly bytes: Uint8Array;
  readonly sha256?: string;
}

export interface StoreCoverParams {
  readonly bookId: number;
  readonly bytes: Uint8Array;
  readonly extension: string;
}

export interface FileStorageShape {
  readonly readFile: (
    filePath: string,
  ) => Effect.Effect<Uint8Array, StorageError>;
  readonly hashBytes: (bytes: Uint8Array) => string;
  readonly hashFile: (filePath: string) => Effect.Effect<string, StorageError>;
  readonly storeBookFormat: (
    params: StoreBookFormatParams,
  ) => Effect.Effect<StoredBookFormat, StorageError>;
  readonly storeCover: (
    params: StoreCoverParams,
  ) => Effect.Effect<string, StorageError>;
  readonly readCover: (
    coverPath: string,
  ) => Effect.Effect<CoverData | null, StorageError>;
  readonly readBookFormat: (
    filePath: string,
  ) => Effect.Effect<BookFormatFileData | null, StorageError>;
  readonly deleteCover: (coverPath: string) => Effect.Effect<void, StorageError>;
  readonly deleteBookFiles: (
    bookId: number,
    coverPath?: string | null,
  ) => Effect.Effect<void, StorageError>;
}

export class FileStorage extends Context.Tag("@folio/daemon/FileStorage")<
  FileStorage,
  FileStorageShape
>() {}

function isInsideDirectory(dirPath: string, candidatePath: string): boolean {
  const resolvedDir = path.resolve(dirPath);
  const resolvedCandidate = path.resolve(resolvedDir, candidatePath);
  const rel = path.relative(resolvedDir, resolvedCandidate);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function isSameOrInsideDirectory(
  dirPath: string,
  candidatePath: string,
): boolean {
  const resolvedDir = path.resolve(dirPath);
  const resolvedCandidate = path.resolve(resolvedDir, candidatePath);
  const rel = path.relative(resolvedDir, resolvedCandidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    err.code === "ENOENT"
  );
}

function toStorageError(targetPath: string, cause: unknown): StorageError {
  return new StorageError({
    message: cause instanceof Error ? cause.message : String(cause),
    path: targetPath,
  });
}

function tryFs<A>(
  targetPath: string,
  fn: () => Promise<A>,
): Effect.Effect<A, StorageError> {
  return Effect.tryPromise({
    try: fn,
    catch: (cause) => toStorageError(targetPath, cause),
  });
}

export function slugifyFilename(input: string): string {
  const normalized = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return normalized.length > 0 ? normalized : "book";
}

export function normalizeFormatExtension(ext: string): string {
  const cleaned = ext
    .trim()
    .replace(/^\.+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return cleaned.length > 0 ? cleaned : "bin";
}

export function normalizeCoverExtension(ext: string): string {
  const lower = ext.trim().toLowerCase();
  const withDot = lower.startsWith(".") ? lower : `.${lower}`;
  switch (withDot) {
    case ".jpg":
    case ".jpeg":
    case ".png":
    case ".webp":
    case ".gif":
      return withDot;
    default:
      return ".jpg";
  }
}

export function coverContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    default:
      return "application/octet-stream";
  }
}

export function bookFormatContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".pdf":
      return "application/pdf";
    case ".epub":
      return "application/epub+zip";
    case ".azw3":
      return "application/vnd.amazon.ebook";
    case ".mobi":
      return "application/x-mobipocket-ebook";
    case ".cbz":
      return "application/vnd.comicbook+zip";
    default:
      return "application/octet-stream";
  }
}

export function computeSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeFileStorage(config: FileStorageConfig): FileStorageShape {
  const readFile = (filePath: string): Effect.Effect<Uint8Array, StorageError> =>
    tryFs(filePath, async () => {
      const buf = await fs.readFile(filePath);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    });

  const hashBytes = (bytes: Uint8Array): string => computeSha256(bytes);

  const hashFile = (filePath: string): Effect.Effect<string, StorageError> =>
    readFile(filePath).pipe(Effect.map(computeSha256));

  const storeBookFormat = (
    params: StoreBookFormatParams,
  ): Effect.Effect<StoredBookFormat, StorageError> =>
    Effect.gen(function* () {
      const bookDir = path.join(config.booksDir, String(params.bookId));
      const slug = slugifyFilename(params.title);
      const ext = normalizeFormatExtension(params.extension);
      const destPath = path.join(bookDir, `${slug}.${ext}`);

      yield* tryFs(bookDir, () => fs.mkdir(bookDir, { recursive: true }));
      yield* tryFs(destPath, () => fs.writeFile(destPath, params.bytes));

      return {
        filePath: destPath,
        sizeBytes: params.bytes.byteLength,
        sha256: params.sha256 ?? computeSha256(params.bytes),
      };
    });

  const storeCover = (
    params: StoreCoverParams,
  ): Effect.Effect<string, StorageError> =>
    Effect.gen(function* () {
      const ext = normalizeCoverExtension(params.extension);
      const destPath = path.join(
        config.coversDir,
        `book-${params.bookId}${ext}`,
      );

      yield* tryFs(config.coversDir, () =>
        fs.mkdir(config.coversDir, { recursive: true }),
      );
      yield* tryFs(destPath, () => fs.writeFile(destPath, params.bytes));

      return destPath;
    });

  const readCover = (
    coverPath: string,
  ): Effect.Effect<CoverData | null, StorageError> => {
    const resolvedCoversDir = path.resolve(config.coversDir);
    const resolvedTarget = path.resolve(resolvedCoversDir, coverPath);
    if (!isInsideDirectory(resolvedCoversDir, resolvedTarget)) {
      return Effect.succeed(null);
    }

    return Effect.tryPromise({
      try: async () => {
        const realCoversDir = await fs.realpath(resolvedCoversDir);
        const realTarget = await fs.realpath(resolvedTarget);
        if (!isInsideDirectory(realCoversDir, realTarget)) {
          return null;
        }
        const buf = await fs.readFile(realTarget);
        return {
          bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
          contentType: coverContentType(realTarget),
        };
      },
      catch: (cause) => cause,
    }).pipe(
      Effect.catchAll((cause) => {
        if (isEnoent(cause)) {
          return Effect.succeed(null);
        }
        return Effect.fail(toStorageError(coverPath, cause));
      }),
    );
  };

  const readBookFormat = (
    filePath: string,
  ): Effect.Effect<BookFormatFileData | null, StorageError> => {
    if (filePath.length === 0 || filePath.includes("\0")) {
      return Effect.succeed(null);
    }
    const resolvedBooksDir = path.resolve(config.booksDir);
    const resolvedTarget = path.resolve(resolvedBooksDir, filePath);
    if (!isInsideDirectory(resolvedBooksDir, resolvedTarget)) {
      return Effect.succeed(null);
    }

    return Effect.tryPromise({
      try: async () => {
        const realBooksDir = await fs.realpath(resolvedBooksDir);
        const realTarget = await fs.realpath(resolvedTarget);
        if (!isInsideDirectory(realBooksDir, realTarget)) {
          return null;
        }
        const buf = await fs.readFile(realTarget);
        const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        return {
          bytes,
          contentType: bookFormatContentType(realTarget),
          sizeBytes: bytes.byteLength,
        };
      },
      catch: (cause) => cause,
    }).pipe(
      Effect.catchAll((cause) => {
        if (isEnoent(cause)) {
          return Effect.succeed(null);
        }
        return Effect.fail(toStorageError(filePath, cause));
      }),
    );
  };

  const deleteCover = (
    coverPath: string,
  ): Effect.Effect<void, StorageError> =>
    Effect.gen(function* () {
      if (coverPath.length === 0) {
        return;
      }
      const resolvedCoversDir = path.resolve(config.coversDir);
      const resolvedTarget = path.resolve(resolvedCoversDir, coverPath);
      if (!isInsideDirectory(resolvedCoversDir, resolvedTarget)) {
        return;
      }

      const safeToDelete = yield* Effect.tryPromise({
        try: async () => {
          const realCoversDir = await fs.realpath(resolvedCoversDir);
          const realParent = await fs.realpath(path.dirname(resolvedTarget));
          return isSameOrInsideDirectory(realCoversDir, realParent);
        },
        catch: (cause) => cause,
      }).pipe(
        Effect.catchAll((cause) => {
          if (isEnoent(cause)) {
            return Effect.succeed(false);
          }
          return Effect.fail(toStorageError(coverPath, cause));
        }),
      );

      if (safeToDelete) {
        yield* tryFs(resolvedTarget, () =>
          fs.rm(resolvedTarget, { force: true }),
        );
      }
    });

  const deleteBookFiles = (
    bookId: number,
    coverPath?: string | null,
  ): Effect.Effect<void, StorageError> =>
    Effect.gen(function* () {
      const bookDir = path.join(config.booksDir, String(bookId));
      yield* tryFs(bookDir, () =>
        fs.rm(bookDir, { recursive: true, force: true }),
      );
      if (coverPath !== undefined && coverPath !== null && coverPath.length > 0) {
        yield* deleteCover(coverPath);
      }
    });

  return {
    readFile,
    hashBytes,
    hashFile,
    storeBookFormat,
    storeCover,
    readCover,
    readBookFormat,
    deleteCover,
    deleteBookFiles,
  };
}

export function makeFileStorageLayer(
  config: FileStorageConfig,
): Layer.Layer<FileStorage> {
  return Layer.succeed(FileStorage, makeFileStorage(config));
}
