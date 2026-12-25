import type {
  DaemonSupervisorState,
  DaemonSupervisorStatus,
} from "app-foliodaemon";
import type { DaemonConnectionState } from "../state/library-state";

export type { DaemonSupervisorState, DaemonSupervisorStatus };

export interface NativeFolioDaemonModule {
  readonly getDaemonStatus: () => Promise<DaemonSupervisorStatus>;
  readonly restartDaemon: () => Promise<DaemonSupervisorStatus>;
  readonly getLogPath: () => string;
}

export interface DaemonSupervisorBridge {
  readonly isAvailable: () => boolean;
  readonly getDaemonStatus: () => Promise<DaemonSupervisorStatus | null>;
  readonly restartDaemon: () => Promise<DaemonSupervisorStatus | null>;
  readonly getLogPath: () => string | null;
}

export type ConnectionBannerTone = "info" | "danger";

export interface ConnectionBannerViewModel {
  readonly visible: boolean;
  readonly tone: ConnectionBannerTone;
  readonly showSpinner: boolean;
  readonly headline: string;
  readonly detail: string | null;
  readonly showRestartButton: boolean;
  readonly restartDisabled: boolean;
  readonly showRetryButton: boolean;
  readonly retryDisabled: boolean;
}

export interface ConnectionBannerInput {
  readonly connectionState: DaemonConnectionState;
  readonly errorMessage: string | null;
  readonly supervisorStatus: DaemonSupervisorStatus | null;
  readonly bridgeAvailable: boolean;
  readonly isRestarting: boolean;
}

export interface HealthCheckOptions {
  readonly silent?: boolean;
}

export interface HealthCheckCoordinator {
  readonly run: (
    task: (options: { readonly dispatchChecking: boolean }) => Promise<void>,
    options?: HealthCheckOptions,
  ) => Promise<void>;
  readonly isInFlight: () => boolean;
}

export function createHealthCheckCoordinator(): HealthCheckCoordinator {
  let inFlight: Promise<void> | null = null;

  return {
    isInFlight: () => inFlight !== null,
    run: (task, options) => {
      if (inFlight !== null) {
        return inFlight;
      }
      const dispatchChecking = !(options?.silent ?? false);
      const promise = (async () => {
        await task({ dispatchChecking });
      })().finally(() => {
        if (inFlight === promise) {
          inFlight = null;
        }
      });
      inFlight = promise;
      return promise;
    },
  };
}

const DEFAULT_LOG_PATH_HINT = "~/Library/Logs/Folio/daemon.log";

function formatUnknownError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function createDaemonSupervisorBridge(options: {
  readonly nativeModule?: NativeFolioDaemonModule | null;
  readonly supported?: boolean;
}): DaemonSupervisorBridge {
  const supported = options.supported ?? false;
  const nativeModule = options.nativeModule ?? null;

  const isAvailable = (): boolean => supported && nativeModule !== null;

  const getLogPath = (): string | null => {
    if (!supported || nativeModule === null) {
      return null;
    }
    try {
      return nativeModule.getLogPath();
    } catch {
      return null;
    }
  };

  const getDaemonStatus = async (): Promise<DaemonSupervisorStatus | null> => {
    if (!supported || nativeModule === null) {
      return null;
    }
    try {
      return await nativeModule.getDaemonStatus();
    } catch {
      return null;
    }
  };

  const restartDaemon = async (): Promise<DaemonSupervisorStatus | null> => {
    if (!supported || nativeModule === null) {
      return null;
    }
    try {
      return await nativeModule.restartDaemon();
    } catch (error) {
      return {
        state: "failed",
        managed: false,
        logPath: getLogPath() ?? DEFAULT_LOG_PATH_HINT,
        lastError: formatUnknownError(error),
        restartCount: 0,
      };
    }
  };

  return {
    isAvailable,
    getDaemonStatus,
    restartDaemon,
    getLogPath,
  };
}

export function createUnavailableDaemonSupervisorBridge(): DaemonSupervisorBridge {
  return createDaemonSupervisorBridge({
    supported: false,
    nativeModule: null,
  });
}

export function formatDisplayLogPath(logPath: string): string {
  const trimmed = logPath.trim();
  if (trimmed.length === 0) {
    return DEFAULT_LOG_PATH_HINT;
  }
  const macHomeMatch = /^\/Users\/[^/]+(\/.*)$/.exec(trimmed);
  if (macHomeMatch !== null && macHomeMatch[1] !== undefined) {
    return `~${macHomeMatch[1]}`;
  }
  return trimmed;
}

export function shouldPollDaemonSupervisor(
  connectionState: DaemonConnectionState,
  _supervisorStatus: DaemonSupervisorStatus | null,
  bridgeAvailable: boolean,
): boolean {
  if (!bridgeAvailable) {
    return false;
  }
  return connectionState !== "connected";
}

export function formatConnectionBannerContent(
  input: ConnectionBannerInput,
): ConnectionBannerViewModel {
  if (input.connectionState === "connected") {
    return {
      visible: false,
      tone: "info",
      showSpinner: false,
      headline: "",
      detail: null,
      showRestartButton: false,
      restartDisabled: true,
      showRetryButton: false,
      retryDisabled: true,
    };
  }

  const status = input.supervisorStatus;

  if (input.isRestarting || status?.state === "restarting") {
    const attemptSuffix =
      status?.state === "restarting" && status.restartCount > 0
        ? ` (attempt ${status.restartCount})`
        : "";
    return {
      visible: true,
      tone: "info",
      showSpinner: true,
      headline: `Restarting Folio daemon${attemptSuffix}...`,
      detail: status?.lastError ?? null,
      showRestartButton: input.bridgeAvailable,
      restartDisabled: true,
      showRetryButton: true,
      retryDisabled: true,
    };
  }

  if (
    status?.state === "starting" ||
    (input.connectionState === "connecting" && status?.state !== "failed")
  ) {
    return {
      visible: true,
      tone: "info",
      showSpinner: true,
      headline:
        status?.state === "starting"
          ? "Starting Folio daemon..."
          : "Connecting to Folio daemon...",
      detail: null,
      showRestartButton: input.bridgeAvailable,
      restartDisabled: true,
      showRetryButton: true,
      retryDisabled: true,
    };
  }

  if (status?.state === "failed") {
    const displayLog = formatDisplayLogPath(status.logPath);
    return {
      visible: true,
      tone: "danger",
      showSpinner: false,
      headline: `Folio daemon failed to start — check ${displayLog}`,
      detail: status.lastError ?? input.errorMessage,
      showRestartButton: input.bridgeAvailable,
      restartDisabled: false,
      showRetryButton: true,
      retryDisabled: false,
    };
  }

  if (status?.state === "external" || status?.state === "running") {
    return {
      visible: true,
      tone: "danger",
      showSpinner: false,
      headline:
        status.state === "external"
          ? "External Folio daemon is unreachable"
          : "Folio daemon is unreachable",
      detail: input.errorMessage ?? status.lastError ?? null,
      showRestartButton: input.bridgeAvailable,
      restartDisabled: false,
      showRetryButton: true,
      retryDisabled: false,
    };
  }

  return {
    visible: true,
    tone: "danger",
    showSpinner: false,
    headline: input.bridgeAvailable
      ? "Folio daemon is not running"
      : "Folio daemon is not running — run `bun run daemon`",
    detail: input.errorMessage,
    showRestartButton: input.bridgeAvailable,
    restartDisabled: false,
    showRetryButton: true,
    retryDisabled: false,
  };
}
