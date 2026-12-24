import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig, type FolioConfig } from "./config";
import { makeLiveLibraryServiceLayer } from "./daemon";
import { createFolioMcpServer, type FolioMcpServer } from "./mcp-server";

export interface RunningMcpServer {
  readonly mcp: FolioMcpServer;
  readonly config: FolioConfig;
  readonly stop: () => Promise<void>;
}

export async function startStdioMcpServer(
  overrides: Partial<FolioConfig> = {},
): Promise<RunningMcpServer> {
  const config = loadConfig(overrides);
  const serviceLayer = makeLiveLibraryServiceLayer(config);
  const mcp = createFolioMcpServer(serviceLayer);
  const transport = new StdioServerTransport();

  await mcp.connect(transport);

  const stop = async (): Promise<void> => {
    await mcp.close();
  };

  return { mcp, config, stop };
}

if (import.meta.main) {
  startStdioMcpServer()
    .then((running) => {
      console.error(
        `[folio-mcp] stdio server ready (dataDir=${running.config.dataDir})`,
      );

      let shuttingDown = false;
      const shutdown = (): void => {
        if (shuttingDown) {
          return;
        }
        shuttingDown = true;
        void running.stop().finally(() => {
          process.exit(0);
        });
      };

      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
      process.stdin.once("end", shutdown);
      process.stdin.once("close", shutdown);
    })
    .catch((err) => {
      console.error(
        `[folio-mcp] failed to start: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    });
}
