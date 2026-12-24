import { iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";
import type { EpubReaderTheme, EpubScrollEvent } from "./FolioReaderTypes";

export * from "#nitro/NativeFolioEpubView";

@iOS({ language: "swift", implementation: { className: "HybridFolioEpubView" } })
export declare class NativeFolioEpubView extends View {
  public constructor();

  url: string;
  theme: EpubReaderTheme;
  fontSize: number;
  initialScrollRatio: number;

  setOnScrollProgress(listener?: (event: EpubScrollEvent) => void): void;
}
