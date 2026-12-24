export type EpubReaderTheme = "system" | "light" | "sepia" | "dark";

export interface PdfProgressEvent {
  page: number;
  pageCount: number;
  percent: number;
}

export interface EpubScrollEvent {
  scrollRatio: number;
}
