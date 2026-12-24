import { iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";
import type { PdfProgressEvent } from "./FolioReaderTypes";

export * from "#nitro/NativeFolioPdfView";

@iOS({ language: "swift", implementation: { className: "HybridFolioPdfView" } })
export declare class NativeFolioPdfView extends View {
  public constructor();

  url: string;
  page: number;
  scaleFactor: number;

  setOnProgressChange(listener?: (event: PdfProgressEvent) => void): void;
}
