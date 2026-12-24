import { FolioDaemon } from "app-foliodaemon";
import { isDesktopSupported } from "nitro-ui-desktop";
import {
  createDaemonSupervisorBridge,
  type DaemonSupervisorBridge,
  type NativeFolioDaemonModule,
} from "./daemon-supervisor";

function resolveNativeFolioDaemonModule(): NativeFolioDaemonModule | null {
  try {
    if (!isDesktopSupported()) {
      return null;
    }
    if (
      typeof FolioDaemon.getDaemonStatus !== "function" ||
      typeof FolioDaemon.restartDaemon !== "function" ||
      typeof FolioDaemon.getLogPath !== "function"
    ) {
      return null;
    }
    return {
      getDaemonStatus: () => FolioDaemon.getDaemonStatus(),
      restartDaemon: () => FolioDaemon.restartDaemon(),
      getLogPath: () => FolioDaemon.getLogPath(),
    };
  } catch {
    return null;
  }
}

export function createNativeDaemonSupervisorBridge(): DaemonSupervisorBridge {
  const nativeModule = resolveNativeFolioDaemonModule();
  return createDaemonSupervisorBridge({
    supported: nativeModule !== null,
    nativeModule,
  });
}
