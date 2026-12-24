import { describe, expect, test } from "bun:test";
import type { BookFormat, EpubSpineItem } from "@folio/schema";
import {
  DEFAULT_FONT_SIZE,
  DEFAULT_PDF_SCALE,
  MAX_FONT_SIZE,
  MAX_PDF_SCALE,
  MIN_FONT_SIZE,
  MIN_PDF_SCALE,
  clampFontSize,
  clampPdfScale,
  clampScrollRatio,
  computeEpubPercent,
  computePdfPercent,
  createDefaultReaderPreferences,
  findSpineIndexForHref,
  formatProgressPercent,
  getReadableFormats,
  isReaderTheme,
  parseEpubLocator,
  parsePdfLocator,
  serializeEpubLocator,
  serializePdfLocator,
  shouldPromptFinish,
} from "../src/state/reader-state";

describe("reader-state", () => {
  test("serializes and parses EPUB locators cleanly", () => {
    const serialized = serializeEpubLocator("OEBPS/Text/ch01.xhtml", 0.425);
    expect(serialized).toBe("OEBPS/Text/ch01.xhtml#0.4250");

    expect(parseEpubLocator(serialized)).toEqual({
      href: "OEBPS/Text/ch01.xhtml",
      scrollRatio: 0.425,
    });

    // Strips any existing fragment when serializing and clamps ratio
    expect(serializeEpubLocator("ch02.xhtml#sec1", 1.5)).toBe("ch02.xhtml#1.0000");
    expect(serializeEpubLocator("ch02.xhtml", -0.2)).toBe("ch02.xhtml#0.0000");

    // Handles locator without scroll ratio or non-numeric fragment
    expect(parseEpubLocator("OEBPS/ch03.xhtml")).toEqual({
      href: "OEBPS/ch03.xhtml",
      scrollRatio: 0,
    });
    expect(parseEpubLocator("OEBPS/ch03.xhtml#section-2")).toEqual({
      href: "OEBPS/ch03.xhtml",
      scrollRatio: 0,
    });
    expect(parseEpubLocator("   ")).toBeNull();
    expect(parseEpubLocator("#0.5")).toBeNull();
  });

  test("serializes and parses PDF locators cleanly", () => {
    expect(serializePdfLocator(12)).toBe("page:12");
    expect(serializePdfLocator(0)).toBe("page:1");
    expect(serializePdfLocator(-5)).toBe("page:1");
    expect(serializePdfLocator(3.9)).toBe("page:3");

    expect(parsePdfLocator("page:12")).toBe(12);
    expect(parsePdfLocator("PAGE:1")).toBe(1);
    expect(parsePdfLocator("page:0")).toBeNull();
    expect(parsePdfLocator("page:-2")).toBeNull();
    expect(parsePdfLocator("ch1.xhtml#0.5")).toBeNull();
    expect(parsePdfLocator("")).toBeNull();
  });

  test("computes overall EPUB percentage across spine chapters", () => {
    expect(computeEpubPercent(0, 0, 4)).toBe(0);
    expect(computeEpubPercent(0, 0.5, 4)).toBe(12.5);
    expect(computeEpubPercent(1, 0.5, 4)).toBe(37.5);
    expect(computeEpubPercent(3, 1, 4)).toBe(100);
    expect(computeEpubPercent(0, 0.5, 0)).toBe(0);
    // Out-of-bounds clamping
    expect(computeEpubPercent(10, 2, 4)).toBe(100);
    expect(computeEpubPercent(-2, -1, 4)).toBe(0);
  });

  test("computes PDF percentage from 1-based page and pageCount", () => {
    expect(computePdfPercent(1, 100)).toBe(1);
    expect(computePdfPercent(50, 100)).toBe(50);
    expect(computePdfPercent(100, 100)).toBe(100);
    expect(computePdfPercent(1, 1)).toBe(100);
    expect(computePdfPercent(5, 0)).toBe(0);
    expect(computePdfPercent(150, 100)).toBe(100);
  });

  test("manages reader preferences and clamping", () => {
    expect(createDefaultReaderPreferences()).toEqual({
      theme: "system",
      fontSize: DEFAULT_FONT_SIZE,
      tocOpen: false,
      pdfScale: DEFAULT_PDF_SCALE,
    });

    expect(clampFontSize(10)).toBe(MIN_FONT_SIZE);
    expect(clampFontSize(40)).toBe(MAX_FONT_SIZE);
    expect(clampFontSize(20.4)).toBe(20);
    expect(clampFontSize(Number.NaN)).toBe(DEFAULT_FONT_SIZE);

    expect(clampPdfScale(0.1)).toBe(MIN_PDF_SCALE);
    expect(clampPdfScale(5.0)).toBe(MAX_PDF_SCALE);
    expect(clampPdfScale(1.25)).toBe(1.25);
    expect(clampPdfScale(Number.POSITIVE_INFINITY)).toBe(DEFAULT_PDF_SCALE);

    expect(clampScrollRatio(-0.5)).toBe(0);
    expect(clampScrollRatio(1.5)).toBe(1);
    expect(clampScrollRatio(Number.NaN)).toBe(0);
  });

  test("detects finish prompt threshold only when percent >= 98 and not already finished", () => {
    expect(shouldPromptFinish(97.9, "reading")).toBe(false);
    expect(shouldPromptFinish(98, "reading")).toBe(true);
    expect(shouldPromptFinish(100, "unread")).toBe(true);
    expect(shouldPromptFinish(98, "finished")).toBe(false);
    expect(shouldPromptFinish(100, "finished")).toBe(false);
    expect(shouldPromptFinish(Number.NaN, "reading")).toBe(false);
  });

  test("finds spine index for hrefs with or without fragments", () => {
    const spine: readonly EpubSpineItem[] = [
      { id: "c1", href: "OEBPS/ch1.xhtml", mediaType: "application/xhtml+xml" },
      { id: "c2", href: "OEBPS/ch2.xhtml", mediaType: "application/xhtml+xml" },
    ];

    expect(findSpineIndexForHref(spine, "OEBPS/ch2.xhtml")).toBe(1);
    expect(findSpineIndexForHref(spine, "OEBPS/ch2.xhtml#sec-3")).toBe(1);
    expect(findSpineIndexForHref(spine, "/OEBPS/ch1.xhtml")).toBe(0);
    expect(findSpineIndexForHref(spine, "oebps/ch2.xhtml")).toBe(1);
    expect(findSpineIndexForHref(spine, "missing.xhtml")).toBe(-1);
  });

  test("detects readable EPUB and PDF formats from BookFormat list", () => {
    const makeFmt = (id: number, format: string): BookFormat => ({
      id,
      bookId: 1,
      format,
      filePath: `/tmp/book.${format}`,
      sizeBytes: 1024,
      sha256: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    expect(getReadableFormats([makeFmt(1, "EPUB")])).toEqual({
      hasEpub: true,
      hasPdf: false,
    });
    expect(getReadableFormats([makeFmt(1, "pdf"), makeFmt(2, "azw3")])).toEqual({
      hasEpub: false,
      hasPdf: true,
    });
    expect(getReadableFormats([makeFmt(1, "epub"), makeFmt(2, "pdf")])).toEqual({
      hasEpub: true,
      hasPdf: true,
    });
    expect(getReadableFormats([makeFmt(1, "mobi")])).toEqual({
      hasEpub: false,
      hasPdf: false,
    });
  });

  test("formats progress percentage and validates reader themes", () => {
    expect(formatProgressPercent(0)).toBe("0%");
    expect(formatProgressPercent(42.6)).toBe("43%");
    expect(formatProgressPercent(100)).toBe("100%");
    expect(isReaderTheme("sepia")).toBe(true);
    expect(isReaderTheme("neon")).toBe(false);
  });
});
