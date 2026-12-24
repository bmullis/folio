import type { ClippingType, ReadingStatus } from "@folio/schema";

export interface FolioTheme {
  readonly isDark: boolean;
  readonly windowBg: string;
  readonly sidebarBg: string;
  readonly surfaceBg: string;
  readonly elevatedBg: string;
  readonly selectedBg: string;
  readonly border: string;
  readonly divider: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textTertiary: string;
  readonly accent: string;
  readonly accentMuted: string;
  readonly dangerBg: string;
  readonly dangerBorder: string;
  readonly dangerText: string;
  readonly successBg: string;
  readonly successText: string;
  readonly tagBg: string;
  readonly tagText: string;
}

export function getFolioTheme(colorScheme: string | null | undefined): FolioTheme {
  const isDark = colorScheme === "dark";
  if (isDark) {
    return {
      isDark: true,
      windowBg: "#1c1c1e",
      sidebarBg: "#232326",
      surfaceBg: "#26262a",
      elevatedBg: "#2e2e33",
      selectedBg: "#0a84ff2e",
      border: "#38383d",
      divider: "#303036",
      textPrimary: "#f5f5f7",
      textSecondary: "#a1a1a6",
      textTertiary: "#7c7c82",
      accent: "#0a84ff",
      accentMuted: "#0a84ff24",
      dangerBg: "#3d1e1e",
      dangerBorder: "#7a3030",
      dangerText: "#ff9b9b",
      successBg: "#1b3625",
      successText: "#6ee79c",
      tagBg: "#34343b",
      tagText: "#c7c7cc",
    };
  }

  return {
    isDark: false,
    windowBg: "#ffffff",
    sidebarBg: "#f5f5f7",
    surfaceBg: "#fafafa",
    elevatedBg: "#f0f0f3",
    selectedBg: "#007aff1f",
    border: "#e2e2e7",
    divider: "#e5e5ea",
    textPrimary: "#1d1d1f",
    textSecondary: "#6e6e73",
    textTertiary: "#8e8e93",
    accent: "#007aff",
    accentMuted: "#007aff18",
    dangerBg: "#fff1f0",
    dangerBorder: "#f5b5b0",
    dangerText: "#b42318",
    successBg: "#ecfdf3",
    successText: "#067647",
    tagBg: "#ebebef",
    tagText: "#48484d",
  };
}

const COVER_PALETTE: ReadonlyArray<{ readonly bg: string; readonly accent: string }> = [
  { bg: "#2b4162", accent: "#4a6fa5" },
  { bg: "#3b5249", accent: "#5c8374" },
  { bg: "#6b3e4e", accent: "#9b5c71" },
  { bg: "#5c4738", accent: "#8c6d56" },
  { bg: "#3d3b66", accent: "#625fa3" },
  { bg: "#2e5563", accent: "#4a8499" },
  { bg: "#664d36", accent: "#997452" },
  { bg: "#494159", accent: "#73668c" },
];

export function getFallbackCoverColors(bookId: number): {
  readonly bg: string;
  readonly accent: string;
} {
  const index = Math.abs(bookId) % COVER_PALETTE.length;
  return COVER_PALETTE[index] ?? { bg: "#2b4162", accent: "#4a6fa5" };
}

export function getReadingStatusBadge(
  status: ReadingStatus,
  isDark: boolean,
): { readonly label: string; readonly bg: string; readonly fg: string } {
  switch (status) {
    case "reading":
      return {
        label: "Reading",
        bg: isDark ? "#1a3554" : "#e5f1ff",
        fg: isDark ? "#66b2ff" : "#0059b3",
      };
    case "finished":
      return {
        label: "Finished",
        bg: isDark ? "#1b3625" : "#e6f6ec",
        fg: isDark ? "#6ee79c" : "#137333",
      };
    case "unread":
      return {
        label: "Unread",
        bg: isDark ? "#333338" : "#ececf0",
        fg: isDark ? "#b4b4bc" : "#55555c",
      };
  }
}

export function getClippingTypeBadge(
  clippingType: ClippingType,
  isDark: boolean,
): { readonly label: string; readonly bg: string; readonly fg: string } {
  switch (clippingType) {
    case "highlight":
      return {
        label: "Highlight",
        bg: isDark ? "#3d3316" : "#fef7d6",
        fg: isDark ? "#ffd666" : "#8a6100",
      };
    case "note":
      return {
        label: "Note",
        bg: isDark ? "#1a3554" : "#e5f1ff",
        fg: isDark ? "#66b2ff" : "#0059b3",
      };
    case "bookmark":
      return {
        label: "Bookmark",
        bg: isDark ? "#333338" : "#ececf0",
        fg: isDark ? "#b4b4bc" : "#55555c",
      };
  }
}
