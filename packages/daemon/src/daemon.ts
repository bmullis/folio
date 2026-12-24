import { Layer } from "effect";
import type { DatabaseError } from "@folio/schema";
import packageJson from "../package.json";
import { makeCalibreConverterLayer } from "./calibre-converter";
import { CalibreImporterLive } from "./calibre-importer";
import {
  defaultDeviceProfileFromConfig,
  loadConfig,
  type FolioConfig,
} from "./config";
import { makeLibraryRepoLayer } from "./db";
import { EpubExtractorLive } from "./epub";
import { makeFileStorageLayer } from "./file-storage";
import { createRouter, type HttpRouter } from "./http-router";
import { makeKindleTransportLayer } from "./kindle-transport";
import { LibraryService, makeLibraryServiceLayer } from "./library-service";
import { MetadataFetcherLive } from "./metadata-fetch";

export interface RunningDaemon {
  readonly server: ReturnType<typeof Bun.serve>;
  readonly router: HttpRouter;
  readonly config: FolioConfig;
  readonly stop: () => Promise<void>;
}

export function makeLiveLibraryServiceLayer(
  config: FolioConfig,
): Layer.Layer<LibraryService, DatabaseError> {
  const repoLayer = makeLibraryRepoLayer(config.dbPath);
  const storageLayer = makeFileStorageLayer({
    booksDir: config.booksDir,
    coversDir: config.coversDir,
  });
  const calibreLayer = makeCalibreConverterLayer(
    config.calibreBinDir !== undefined
      ? { calibreBinDir: config.calibreBinDir }
      : {},
  );
  const transportLayer = makeKindleTransportLayer(
    config.sshPassword !== undefined ? { sshPassword: config.sshPassword } : {},
  );
  const coreStorageAndRepo = Layer.mergeAll(repoLayer, storageLayer);
  const calibreImporterLayer = CalibreImporterLive.pipe(
    Layer.provide(coreStorageAndRepo),
  );

  return makeLibraryServiceLayer({
    dataDir: config.dataDir,
    version: packageJson.version,
    defaultDeviceProfile: defaultDeviceProfileFromConfig(config),
  }).pipe(
    Layer.provide(
      Layer.mergeAll(
        coreStorageAndRepo,
        EpubExtractorLive,
        MetadataFetcherLive,
        calibreLayer,
        calibreImporterLayer,
        transportLayer,
      ),
    ),
  );
}

export function startDaemon(
  overrides: Partial<FolioConfig> = {},
): RunningDaemon {
  const config = loadConfig(overrides);
  const serviceLayer = makeLiveLibraryServiceLayer(config);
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
