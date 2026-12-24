import { useMemo } from "react";
import type { Book } from "@folio/schema";
import {
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  View,
} from "nitro-ui-renderer";
import { BookCover } from "./BookCover";
import { getReadingStatusBadge, type FolioTheme } from "./theme";

export interface LibraryListProps {
  readonly books: readonly Book[];
  readonly selectedBookId: number | null;
  readonly getCoverUrl: (bookId: number) => string;
  readonly onSelectBook: (bookId: number) => void;
  readonly theme: FolioTheme;
}

interface BookListRowProps {
  readonly book: Book;
  readonly selected: boolean;
  readonly coverUrl: string;
  readonly onSelect: (bookId: number) => void;
  readonly theme: FolioTheme;
}

function formatSeries(book: Book): string | null {
  if (book.series === null || book.series.trim().length === 0) {
    return null;
  }
  return book.seriesIndex !== null
    ? `${book.series} #${book.seriesIndex}`
    : book.series;
}

function BookListRow({
  book,
  selected,
  coverUrl,
  onSelect,
  theme,
}: BookListRowProps) {
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer();
    tap.onTap = () => onSelect(book.id);
    return [tap];
  }, [book.id, onSelect]);

  const statusBadge = getReadingStatusBadge(book.readingStatus, theme.isDark);
  const authorText =
    book.authors.length > 0 ? book.authors.join(", ") : "Unknown Author";
  const seriesText = formatSeries(book);
  const visibleTags = book.tags.slice(0, 3);

  return (
    <View
      gestureRecognizers={gestures}
      style={{
        background: selected ? theme.selectedBg : "transparent",
        borderColor: selected ? theme.accent : theme.divider,
        cornerRadius: 8,
      }}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 12,
        borderWidth: selected ? 1 : 0,
      }}
    >
      <BookCover
        book={book}
        coverUrl={coverUrl}
        width={34}
        height={50}
        cornerRadius={4}
        compact
      />

      <View layout={{ flex: 2, gap: 2 }}>
        <Text
          fontSize={13}
          fontWeight="semibold"
          color={theme.textPrimary}
          numberOfLines={1}
        >
          {book.title}
        </Text>
        <Text fontSize={12} color={theme.textSecondary} numberOfLines={1}>
          {authorText}
        </Text>
      </View>

      <View layout={{ flex: 1, minWidth: 100 }}>
        {seriesText !== null ? (
          <Text fontSize={12} color={theme.textSecondary} numberOfLines={1}>
            {seriesText}
          </Text>
        ) : (
          <Text fontSize={12} color={theme.textTertiary} numberOfLines={1}>
            —
          </Text>
        )}
      </View>

      <View
        layout={{
          flex: 1,
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 4,
          alignItems: "center",
        }}
      >
        {visibleTags.map((tag) => (
          <View
            key={tag}
            style={{ background: theme.tagBg, cornerRadius: 4 }}
            layout={{ paddingHorizontal: 6, paddingVertical: 2 }}
          >
            <Text fontSize={10} color={theme.tagText} numberOfLines={1}>
              {tag}
            </Text>
          </View>
        ))}
        {book.tags.length > visibleTags.length ? (
          <Text fontSize={10} color={theme.textTertiary} numberOfLines={1}>
            {`+${book.tags.length - visibleTags.length}`}
          </Text>
        ) : null}
      </View>

      <View
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          flexShrink: 0,
        }}
      >
        <View
          style={{ background: statusBadge.bg, cornerRadius: 5 }}
          layout={{ paddingHorizontal: 7, paddingVertical: 3 }}
        >
          <Text fontSize={11} fontWeight="medium" color={statusBadge.fg} numberOfLines={1}>
            {statusBadge.label}
          </Text>
        </View>
        {book.syncedToKindle ? (
          <View
            style={{ background: theme.successBg, cornerRadius: 5 }}
            layout={{ paddingHorizontal: 7, paddingVertical: 3 }}
          >
            <Text fontSize={11} fontWeight="medium" color={theme.successText} numberOfLines={1}>
              Synced
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function LibraryList({
  books,
  selectedBookId,
  getCoverUrl,
  onSelectBook,
  theme,
}: LibraryListProps) {
  return (
    <ScrollView layout={{ flex: 1 }}>
      <ScrollViewContent layout={{ padding: 12, gap: 4 }}>
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 12,
            paddingBottom: 6,
            gap: 12,
          }}
        >
          <View layout={{ width: 34 }} />
          <Text
            fontSize={11}
            fontWeight="semibold"
            color={theme.textTertiary}
            layout={{ flex: 2 }}
            numberOfLines={1}
          >
            BOOK
          </Text>
          <Text
            fontSize={11}
            fontWeight="semibold"
            color={theme.textTertiary}
            layout={{ flex: 1, minWidth: 100 }}
            numberOfLines={1}
          >
            SERIES
          </Text>
          <Text
            fontSize={11}
            fontWeight="semibold"
            color={theme.textTertiary}
            layout={{ flex: 1 }}
            numberOfLines={1}
          >
            TAGS
          </Text>
          <Text
            fontSize={11}
            fontWeight="semibold"
            color={theme.textTertiary}
            layout={{ width: 112 }}
            numberOfLines={1}
          >
            STATUS
          </Text>
        </View>

        {books.map((book) => (
          <BookListRow
            key={book.id}
            book={book}
            selected={book.id === selectedBookId}
            coverUrl={getCoverUrl(book.id)}
            onSelect={onSelectBook}
            theme={theme}
          />
        ))}
      </ScrollViewContent>
    </ScrollView>
  );
}
