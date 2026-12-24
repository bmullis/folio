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

export interface LibraryGridProps {
  readonly books: readonly Book[];
  readonly selectedBookId: number | null;
  readonly getCoverUrl: (bookId: number) => string;
  readonly onSelectBook: (bookId: number) => void;
  readonly theme: FolioTheme;
}

interface BookGridCardProps {
  readonly book: Book;
  readonly selected: boolean;
  readonly coverUrl: string;
  readonly onSelect: (bookId: number) => void;
  readonly theme: FolioTheme;
}

function BookGridCard({
  book,
  selected,
  coverUrl,
  onSelect,
  theme,
}: BookGridCardProps) {
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer();
    tap.onTap = () => onSelect(book.id);
    return [tap];
  }, [book.id, onSelect]);

  const statusBadge = getReadingStatusBadge(book.readingStatus, theme.isDark);
  const authorText =
    book.authors.length > 0 ? book.authors.join(", ") : "Unknown Author";

  return (
    <View
      gestureRecognizers={gestures}
      style={{
        background: selected ? theme.selectedBg : "transparent",
        borderColor: selected ? theme.accent : "transparent",
        cornerRadius: 12,
      }}
      layout={{
        width: 162,
        padding: 8,
        gap: 8,
        borderWidth: 2,
      }}
    >
      <BookCover
        book={book}
        coverUrl={coverUrl}
        width={142}
        height={212}
        cornerRadius={8}
      />

      <View layout={{ gap: 3 }}>
        <Text
          fontSize={13}
          fontWeight="semibold"
          color={theme.textPrimary}
          numberOfLines={2}
        >
          {book.title}
        </Text>
        <Text fontSize={11} color={theme.textSecondary} numberOfLines={1}>
          {authorText}
        </Text>

        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            marginTop: 2,
          }}
        >
          <View
            style={{ background: statusBadge.bg, cornerRadius: 4 }}
            layout={{ paddingHorizontal: 5, paddingVertical: 2 }}
          >
            <Text fontSize={10} fontWeight="medium" color={statusBadge.fg} numberOfLines={1}>
              {statusBadge.label}
            </Text>
          </View>
          {book.syncedToKindle ? (
            <View
              style={{ background: theme.successBg, cornerRadius: 4 }}
              layout={{ paddingHorizontal: 5, paddingVertical: 2 }}
            >
              <Text fontSize={10} fontWeight="medium" color={theme.successText} numberOfLines={1}>
                Kindle
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function LibraryGrid({
  books,
  selectedBookId,
  getCoverUrl,
  onSelectBook,
  theme,
}: LibraryGridProps) {
  return (
    <ScrollView layout={{ flex: 1 }}>
      <ScrollViewContent
        layout={{
          flexDirection: "row",
          flexWrap: "wrap",
          padding: 18,
          gap: 14,
        }}
      >
        {books.map((book) => (
          <BookGridCard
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
