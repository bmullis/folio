import fs from "node:fs/promises";
import path from "node:path";
import { Context, Effect, Layer } from "effect";
import { CalibreMissingError, ConversionError } from "@folio/schema";
import { getCalibreSearchPaths, resolveCalibreBinary } from "./config";

export interface CalibreConverterConfig {
  readonly calibreBinDir?: string;
  readonly resolveBinary?: (bin: "ebook-convert") => string | null;
}

export interface CalibreConverterShape {
  readonly isAvailable: () => Effect.Effect<boolean>;
  readonly convert: (
    inputPath: string,
    outputPath: string,
  ) => Effect.Effect<void, CalibreMissingError | ConversionError>;
}

export class CalibreConverter extends Context.Tag(
  "@folio/daemon/CalibreConverter",
)<CalibreConverter, CalibreConverterShape>() {}

function formatLabel(filePath: string, fallback: string): string {
  const ext = path.extname(filePath).replace(/^\.+/, "").trim().toLowerCase();
  return ext.length > 0 ? ext : fallback;
}

export const CALIBRE_INSTALL_GUIDANCE =
  "Calibre's ebook-convert CLI was not found. Install Calibre (e.g. 'brew install --cask calibre' or from https://calibre-ebook.com) or set CALIBRE_BIN_DIR to enable EPUB to AZW3 conversion for stock Kindle.";

function makeCalibreConverter(
  config: CalibreConverterConfig = {},
): CalibreConverterShape {
  const locateBinary = (): string | null =>
    config.resolveBinary !== undefined
      ? config.resolveBinary("ebook-convert")
      : resolveCalibreBinary("ebook-convert", config.calibreBinDir);

  const isAvailable = (): Effect.Effect<boolean> =>
    Effect.sync(() => locateBinary() !== null);

  const convert = (
    inputPath: string,
    outputPath: string,
  ): Effect.Effect<void, CalibreMissingError | ConversionError> =>
    Effect.gen(function* () {
      const binaryPath = locateBinary();
      if (binaryPath === null) {
        return yield* Effect.fail(
          new CalibreMissingError({
            message: CALIBRE_INSTALL_GUIDANCE,
            searchedPaths: getCalibreSearchPaths(
              "ebook-convert",
              config.calibreBinDir,
            ),
          }),
        );
      }

      const sourceFormat = formatLabel(inputPath, "epub");
      const targetFormat = formatLabel(outputPath, "azw3");

      yield* Effect.tryPromise({
        try: () => fs.mkdir(path.dirname(outputPath), { recursive: true }),
        catch: (cause) =>
          new ConversionError({
            message: `Failed to prepare output directory: ${cause instanceof Error ? cause.message : String(cause)}`,
            sourceFormat,
            targetFormat,
          }),
      });

      const result = yield* Effect.tryPromise({
        try: async () => {
          const proc = Bun.spawn([binaryPath, inputPath, outputPath], {
            stdout: "pipe",
            stderr: "pipe",
          });
          const [exitCode, stdoutText, stderrText] = await Promise.all([
            proc.exited,
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
          ]);
          return { exitCode, stdoutText, stderrText };
        },
        catch: (cause) =>
          new ConversionError({
            message: `Failed to execute ebook-convert: ${cause instanceof Error ? cause.message : String(cause)}`,
            sourceFormat,
            targetFormat,
          }),
      });

      if (result.exitCode !== 0) {
        const detail =
          result.stderrText.trim() ||
          result.stdoutText.trim() ||
          `ebook-convert exited with code ${result.exitCode}`;
        return yield* Effect.fail(
          new ConversionError({
            message: `ebook-convert failed (exit ${result.exitCode}): ${detail}`,
            sourceFormat,
            targetFormat,
          }),
        );
      }

      const outputStat = yield* Effect.tryPromise({
        try: () => fs.stat(outputPath),
        catch: () =>
          new ConversionError({
            message: `ebook-convert exited 0 but did not produce output file at ${outputPath}`,
            sourceFormat,
            targetFormat,
          }),
      });

      if (!outputStat.isFile() || outputStat.size === 0) {
        return yield* Effect.fail(
          new ConversionError({
            message: `ebook-convert produced an empty output file at ${outputPath}`,
            sourceFormat,
            targetFormat,
          }),
        );
      }
    });

  return {
    isAvailable,
    convert,
  };
}

export function makeCalibreConverterLayer(
  config: CalibreConverterConfig = {},
): Layer.Layer<CalibreConverter> {
  return Layer.succeed(CalibreConverter, makeCalibreConverter(config));
}

export const CalibreConverterLive: Layer.Layer<CalibreConverter> =
  makeCalibreConverterLayer();
