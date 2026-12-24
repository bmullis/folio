import type { BookFormat, EpubSpineItem, ReadingStatus } from "@folio/schema";

export type ReaderFormat = "epub" | "pdf";
export type ReaderTheme = "system" | "light" | "sepia" | "dark";

export const READER_THEMES: readonly ReaderTheme[] = [
  "system",
  "light",
  "sepia",
  "dark",
];

export const MIN_FONT_SIZE = 14;
export const MAX_FONT_SIZE = 28;
export const DEFAULT_FONT_SIZE = 18;
export const FONT_SIZE_STEP = 2;

export const MIN_PDF_SCALE = 0.5;
export const MAX_PDF_SCALE = 3.0;
export const DEFAULT_PDF_SCALE = 1.0;
export const PDF_SCALE_STEP = 0.25;

export const FINISH_PROMPT_THRESHOLD = 98;

export interface ReaderPreferences {
  readonly theme: ReaderTheme;
  readonly fontSize: number;
  readonly tocOpen: boolean;
  readonly pdfScale: number;
}

export interface EpubLocator {
  readonly href: string;
  readonly scrollRatio: number;
}

export function createDefaultReaderPreferences(): ReaderPreferences {
  return {
    theme: "system",
    fontSize: DEFAULT_FONT_SIZE,
    tocOpen: false,
    pdfScale: DEFAULT_PDF_SCALE,
  };
}

export function clampFontSize(fontSize: number): number {
  if (!Number.isFinite(fontSize)) return DEFAULT_FONT_SIZE;
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(fontSize)));
}

export function clampPdfScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_PDF_SCALE;
  const clamped = Math.min(MAX_PDF_SCALE, Math.max(MIN_PDF_SCALE, scale));
  return Math.round(clamped * 100) / 100;
}

export function clampScrollRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(1, Math.max(0, ratio));
}

export function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, percent));
}

export function stripFragment(href: string): string {
  const hashIndex = href.indexOf("#");
  return hashIndex >= 0 ? href.slice(0, hashIndex) : href;
}

export function serializeEpubLocator(href: string, scrollRatio: number): string {
  const cleanHref = stripFragment(href.trim());
  const ratio = clampScrollRatio(scrollRatio);
  return `${cleanHref}#${ratio.toFixed(4)}`;
}

export function parseEpubLocator(locator: string): EpubLocator | null {
  const trimmed = locator.trim();
  if (trimmed.length === 0) return null;

  const hashIndex = trimmed.lastIndexOf("#");
  if (hashIndex < 0) {
    return { href: trimmed, scrollRatio: 0 };
  }

  const href = trimmed.slice(0, hashIndex).trim();
  if (href.length === 0) return null;

  const rawRatio = trimmed.slice(hashIndex + 1).trim();
  const parsed = Number(rawRatio);
  if (rawRatio.length > 0 && Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
    return { href, scrollRatio: parsed };
  }

  return { href, scrollRatio: 0 };
}

export function serializePdfLocator(page: number): string {
  const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
  return `page:${safePage}`;
}

export function parsePdfLocator(locator: string): number | null {
  const trimmed = locator.trim();
  const match = /^page:(\d+)$/i.exec(trimmed);
  const rawPage = match?.[1];
  if (rawPage === undefined) return null;
  const parsed = Number.parseInt(rawPage, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return null;
  return parsed;
}

export function computeEpubPercent(
  chapterIndex: number,
  scrollRatio: number,
  spineLength: number,
): number {
  if (!Number.isFinite(spineLength) || spineLength <= 0) return 0;
  const safeIndex = Math.min(
    spineLength - 1,
    Math.max(0, Math.floor(Number.isFinite(chapterIndex) ? chapterIndex : 0)),
  );
  const safeRatio = clampScrollRatio(scrollRatio);
  const raw = ((safeIndex + safeRatio) / spineLength) * 100;
  return Math.round(clampPercent(raw) * 10) / 10;
}

export function computePdfPercent(page: number, pageCount: number): number {
  if (!Number.isFinite(pageCount) || pageCount <= 0) return 0;
  const safePage = Math.min(
    pageCount,
    Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)),
  );
  const raw = (safePage / pageCount) * 100;
  return Math.round(clampPercent(raw) * 10) / 10;
}

export function shouldPromptFinish(
  percent: number,
  readingStatus: ReadingStatus,
): boolean {
  return (
    Number.isFinite(percent) &&
    percent >= FINISH_PROMPT_THRESHOLD &&
    readingStatus !== "finished"
  );
}

export function findSpineIndexForHref(
  spine: readonly EpubSpineItem[],
  href: string,
): number {
  const target = stripFragment(href.trim()).replace(/^\/+/, "");
  if (target.length === 0) return -1;

  const exactIndex = spine.findIndex(
    (item) => stripFragment(item.href).replace(/^\/+/, "") === target,
  );
  if (exactIndex >= 0) return exactIndex;

  const lowerTarget = target.toLowerCase();
  return spine.findIndex(
    (item) =>
      stripFragment(item.href).replace(/^\/+/, "").toLowerCase() === lowerTarget,
  );
}

export function getReadableFormats(formats: readonly BookFormat[]): {
  readonly hasEpub: boolean;
  readonly hasPdf: boolean;
} {
  let hasEpub = false;
  let hasPdf = false;
  for (const fmt of formats) {
    const normalized = fmt.format.trim().toLowerCase();
    if (normalized === "epub") hasEpub = true;
    if (normalized === "pdf") hasPdf = true;
  }
  return { hasEpub, hasPdf };
}

export function formatProgressPercent(percent: number): string {
  return `${Math.round(clampPercent(percent))}%`;
}

export function isReaderTheme(value: string): value is ReaderTheme {
  return (
    value === "system" ||
    value === "light" ||
    value === "sepia" ||
    value === "dark"
  );
}
