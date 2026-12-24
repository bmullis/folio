import { Layer } from "effect";
import packageJson from "../package.json";
import {
  loadConfig,
  resolveCalibreBinary,
  type FolioConfig,
} from "./config";
import { makeLibraryRepoLayer } from "./db";
import { EpubExtractorLive } from "./epub";
import { makeFileStorageLayer } from "./file-storage";
import { createRouter, type HttpRouter } from "./http-router";
import { makeLibraryServiceLayer } from "./library-service";
import { MetadataFetcherLive } from "./metadata-fetch";

export interface RunningDaemon {
  readonly server: ReturnType<typeof Bun.serve>;
  readonly router: HttpRouter;
  readonly config: FolioConfig;
  readonly stop: () => Promise<void>;
}

export function startDaemon(
  overrides: Partial<FolioConfig> = {},
): RunningDaemon {
  const config = loadConfig(overrides);
  const calibreAvailable =
    resolveCalibreBinary("ebook-convert", config.calibreBinDir) !== null;

  const repoLayer = makeLibraryRepoLayer(config.dbPath);
  const storageLayer = makeFileStorageLayer({
    booksDir: config.booksDir,
    coversDir: config.coversDir,
  });
  const serviceLayer = makeLibraryServiceLayer({
    dataDir: config.dataDir,
    version: packageJson.version,
    calibreAvailable,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        repoLayer,
        storageLayer,
        EpubExtractorLive,
        MetadataFetcherLive,
      ),
    ),
  );

  const router = createRouter(serviceLayer);

  const server = Bun.serve({
    hostname: config.daemonHost,
    port: config.daemonPort,
    fetch: (request) => router.handle(request),
  });

  const stop = async (): Promise<void> => {
    server.stop(true);
    await router.dispose();
  };

  return { server, router, config, stop };
}

if (import.meta.main) {
  const daemon = startDaemon();
  console.log(
    `[folio-daemon] listening on http://${daemon.config.daemonHost}:${daemon.server.port} (dataDir=${daemon.config.dataDir})`,
  );

  const shutdown = (): void => {
    void daemon.stop().finally(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
