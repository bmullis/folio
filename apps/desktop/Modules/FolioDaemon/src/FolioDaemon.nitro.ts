import { iOS, type HybridObject } from "nitro-core";
import type { DaemonSupervisorStatus } from "./FolioDaemonTypes";

export * from "#nitro/FolioDaemon";

@iOS({ language: "swift", implementation: { className: "HybridFolioDaemon" } })
export declare class FolioDaemon extends HybridObject {
  static getDaemonStatus(): Promise<DaemonSupervisorStatus>;
  static restartDaemon(): Promise<DaemonSupervisorStatus>;
  static getLogPath(): string;
}
