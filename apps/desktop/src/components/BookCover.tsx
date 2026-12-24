import { useMemo } from "react";
import type { Book } from "@folio/schema";
import { Image, Text, View } from "nitro-ui-renderer";
import { ImageLoader } from "nitro-ui-renderer/hybrids";
import { getFallbackCoverColors } from "./theme";

const MAX_CACHED_LOADERS = 400;
const coverLoaderCache = new Map<string, ImageLoader>();

export function getRemoteImageLoader(url: string): ImageLoader {
  const cached = coverLoaderCache.get(url);
  if (cached !== undefined) {
    return cached;
  }

  if (coverLoaderCache.size >= MAX_CACHED_LOADERS) {
    const oldestKey = coverLoaderCache.keys().next().value;
    if (oldestKey !== undefined) {
      coverLoaderCache.delete(oldestKey);
    }
  }

  const loader = new ImageLoader(
    async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Cover HTTP ${response.status}`);
      }
      return response.arrayBuffer();
    },
    { allowCaching: true, decodeOnLoad: true },
  );
  coverLoaderCache.set(url, loader);
  return loader;
}

export interface BookCoverProps {
  readonly book: Book;
  readonly coverUrl: string;
  readonly width: number;
  readonly height: number;
  readonly cornerRadius?: number;
  readonly compact?: boolean;
}

export function BookCover({
  book,
  coverUrl,
  width,
  height,
  cornerRadius = 8,
  compact = false,
}: BookCoverProps) {
  const palette = getFallbackCoverColors(book.id);
  const primaryFormat = book.formats[0]?.format.toUpperCase();

  const loader = useMemo(
    () => (book.hasCover ? getRemoteImageLoader(coverUrl) : undefined),
    [book.hasCover, coverUrl],
  );

  return (
    <View
      style={{
        background: palette.bg,
        cornerRadius,
      }}
      layout={{
        width,
        height,
        overflow: "hidden",
        justifyContent: "space-between",
        padding: compact ? 4 : 12,
      }}
    >
      {/* Subtle spine accent bar on the left edge for fallback jacket */}
      <View
        style={{ background: palette.accent }}
        layout={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          width: compact ? 3 : 7,
        }}
      />

      {!compact ? (
        <View layout={{ paddingLeft: 6, gap: 4 }}>
          <Text
            fontSize={13}
            fontWeight="semibold"
            color="#ffffff"
            numberOfLines={3}
          >
            {book.title}
          </Text>
          {book.authors.length > 0 ? (
            <Text fontSize={11} color="#ffffffcc" numberOfLines={2}>
              {book.authors.join(", ")}
            </Text>
          ) : null}
        </View>
      ) : (
        <View layout={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <Text fontSize={11} fontWeight="bold" color="#ffffffdd" numberOfLines={1}>
            {book.title.slice(0, 2).toUpperCase()}
          </Text>
        </View>
      )}

      {!compact && primaryFormat !== undefined ? (
        <View
          style={{ background: "#00000044", cornerRadius: 4 }}
          layout={{
            alignSelf: "flex-start",
            marginLeft: 6,
            paddingHorizontal: 6,
            paddingVertical: 2,
          }}
        >
          <Text fontSize={10} fontWeight="semibold" color="#ffffffdd" numberOfLines={1}>
            {primaryFormat}
          </Text>
        </View>
      ) : null}

      {loader !== undefined ? (
        <Image
          image={loader}
          recyclingKey={coverUrl}
          resizeMode="cover"
          layout={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
          }}
        />
      ) : null}
    </View>
  );
}
