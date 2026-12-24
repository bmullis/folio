export type DaemonSupervisorState =
  | "idle"
  | "starting"
  | "running"
  | "external"
  | "restarting"
  | "failed";

export interface DaemonSupervisorStatus {
  state: DaemonSupervisorState;
  managed: boolean;
  logPath: string;
  lastError?: string;
  restartCount: number;
}
