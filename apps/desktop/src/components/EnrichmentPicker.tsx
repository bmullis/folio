import { useEffect, useMemo } from "react";
import type {
  ApplyMetadataInputEncoded,
  Book,
  MetadataCandidate,
  MetadataSearchQueryEncoded,
} from "@folio/schema";
import {
  Button,
  Checkbox,
  ProgressIndicator,
  isDesktopSupported,
} from "nitro-ui-desktop";
import {
  Image,
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  TextInput,
  View,
} from "nitro-ui-renderer";
import {
  buildApplyMetadataInput,
  getMetadataSourceLabel,
  hasApplicableEnrichmentFields,
  type EnrichmentAction,
  type EnrichmentFieldKey,
  type EnrichmentState,
} from "../state/inspector-state";
import { getRemoteImageLoader } from "./BookCover";
import type { FolioTheme } from "./theme";

export interface EnrichmentPickerProps {
  readonly book: Book;
  readonly state: EnrichmentState;
  readonly dispatch: (action: EnrichmentAction) => void;
  readonly onSearch: (
    query: Partial<MetadataSearchQueryEncoded>,
  ) => Promise<void>;
  readonly onApply: (
    bookId: number,
    input: ApplyMetadataInputEncoded,
  ) => Promise<void>;
  readonly theme: FolioTheme;
}

function CandidateCoverPreview({
  coverUrl,
  width,
  height,
  theme,
}: {
  readonly coverUrl?: string;
  readonly width: number;
  readonly height: number;
  readonly theme: FolioTheme;
}) {
  const loader = useMemo(
    () => (coverUrl !== undefined ? getRemoteImageLoader(coverUrl) : undefined),
    [coverUrl],
  );

  return (
    <View
      style={{
        background: theme.elevatedBg,
        borderColor: theme.border,
        cornerRadius: 6,
      }}
      layout={{
        width,
        height,
        overflow: "hidden",
        justifyContent: "center",
        alignItems: "center",
        borderWidth: 1,
        flexShrink: 0,
      }}
    >
      <Text fontSize={10} color={theme.textTertiary} textAlign="center">
        No Cover
      </Text>
      {loader !== undefined && coverUrl !== undefined ? (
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

function CandidateRow({
  candidate,
  selected,
  onSelect,
  theme,
}: {
  readonly candidate: MetadataCandidate;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly theme: FolioTheme;
}) {
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer();
    tap.onTap = onSelect;
    return [tap];
  }, [onSelect]);

  const sourceLabel = getMetadataSourceLabel(candidate.source);
  const metaLine = [candidate.publisher, candidate.publishedDate]
    .filter((v): v is string => v !== undefined && v.trim().length > 0)
    .join(" · ");

  return (
    <View
      gestureRecognizers={gestures}
      style={{
        background: selected ? theme.selectedBg : theme.windowBg,
        borderColor: selected ? theme.accent : theme.border,
        cornerRadius: 8,
      }}
      layout={{
        flexDirection: "row",
        padding: 10,
        gap: 10,
        borderWidth: 1,
      }}
    >
      <CandidateCoverPreview
        coverUrl={candidate.coverUrl}
        width={46}
        height={68}
        theme={theme}
      />
      <View layout={{ flex: 1, gap: 3 }}>
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
          }}
        >
          <Text
            fontSize={13}
            fontWeight="semibold"
            color={theme.textPrimary}
            numberOfLines={2}
            layout={{ flex: 1 }}
          >
            {candidate.title}
          </Text>
          <View
            style={{ background: theme.accentMuted, cornerRadius: 4 }}
            layout={{ paddingHorizontal: 6, paddingVertical: 2, flexShrink: 0 }}
          >
            <Text fontSize={10} fontWeight="medium" color={theme.accent}>
              {sourceLabel}
            </Text>
          </View>
        </View>

        {candidate.authors.length > 0 ? (
          <Text fontSize={12} color={theme.textSecondary} numberOfLines={1}>
            {candidate.authors.join(", ")}
          </Text>
        ) : null}

        {metaLine.length > 0 ? (
          <Text fontSize={11} color={theme.textTertiary} numberOfLines={1}>
            {metaLine}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const FIELD_LABELS: ReadonlyArray<{
  readonly key: EnrichmentFieldKey;
  readonly label: string;
}> = [
  { key: "title", label: "Title" },
  { key: "authors", label: "Authors" },
  { key: "publisher", label: "Publisher" },
  { key: "publishedDate", label: "Published Date" },
  { key: "isbn", label: "ISBN" },
  { key: "description", label: "Description" },
  { key: "tags", label: "Tags" },
  { key: "cover", label: "Download & Replace Cover" },
];

export function EnrichmentPicker({
  book,
  state,
  dispatch,
  onSearch,
  onApply,
  theme,
}: EnrichmentPickerProps) {
  // Run initial lookup when opened for this book
  useEffect(() => {
    if (!state.open || state.hasSearched || state.searching) return;
    void onSearch({
      title: state.query.title,
      author: state.query.author,
      isbn: state.query.isbn,
    });
  }, [
    state.open,
    state.hasSearched,
    state.searching,
    state.query.title,
    state.query.author,
    state.query.isbn,
    onSearch,
  ]);

  if (!state.open) {
    return null;
  }

  const selectedCandidate =
    state.selectedIndex !== null
      ? state.candidates[state.selectedIndex] ?? null
      : null;

  const canSearch =
    !state.searching &&
    !state.applying &&
    (state.query.title.trim().length > 0 ||
      state.query.author.trim().length > 0 ||
      state.query.isbn.trim().length > 0);

  const handleRunSearch = () => {
    if (!canSearch) return;
    void onSearch({
      title: state.query.title,
      author: state.query.author,
      isbn: state.query.isbn,
    });
  };

  const canApply =
    selectedCandidate !== null &&
    !state.applying &&
    hasApplicableEnrichmentFields(selectedCandidate, state.fields);

  const handleApply = () => {
    if (!canApply || selectedCandidate === null) return;
    const payload = buildApplyMetadataInput(selectedCandidate, state.fields);
    void onApply(book.id, payload);
  };

  const fieldHasValue = (
    candidate: MetadataCandidate,
    key: EnrichmentFieldKey,
  ): boolean => {
    switch (key) {
      case "title":
        return candidate.title.trim().length > 0;
      case "authors":
        return candidate.authors.length > 0;
      case "publisher":
        return candidate.publisher !== undefined;
      case "publishedDate":
        return candidate.publishedDate !== undefined;
      case "isbn":
        return candidate.isbn !== undefined;
      case "description":
        return candidate.description !== undefined;
      case "tags":
        return candidate.tags.length > 0;
      case "cover":
        return candidate.coverUrl !== undefined;
    }
  };

  return (
    <View
      style={{ background: "#00000077" }}
      layout={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        justifyContent: "center",
        alignItems: "center",
        padding: 28,
      }}
    >
      <View
        style={{
          background: theme.windowBg,
          borderColor: theme.border,
          cornerRadius: 12,
        }}
        layout={{
          width: 780,
          maxWidth: "100%",
          height: 560,
          maxHeight: "100%",
          borderWidth: 1,
          overflow: "hidden",
          flexDirection: "column",
        }}
      >
        {/* Header */}
        <View
          style={{ background: theme.surfaceBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <View layout={{ gap: 2 }}>
            <Text fontSize={15} fontWeight="semibold" color={theme.textPrimary}>
              Fetch Metadata
            </Text>
            <Text fontSize={12} color={theme.textSecondary} numberOfLines={1}>
              {`Search Open Library and Google Books for "${book.title}"`}
            </Text>
          </View>
          {isDesktopSupported() ? (
            <Button
              symbolName="xmark"
              variant="borderless"
              size="small"
              disabled={state.applying}
              accessibilityLabel="Close metadata picker"
              onPress={() => dispatch({ type: "CLOSE" })}
            />
          ) : null}
        </View>

        <View style={{ background: theme.divider }} layout={{ height: 1 }} />

        {/* Search Inputs */}
        <View
          style={{ background: theme.sidebarBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 16,
            paddingVertical: 10,
            gap: 8,
          }}
        >
          <View
            style={{
              background: theme.windowBg,
              borderColor: theme.border,
              cornerRadius: 6,
            }}
            layout={{
              flex: 2,
              height: 28,
              paddingHorizontal: 8,
              justifyContent: "center",
              borderWidth: 1,
            }}
          >
            <TextInput
              key={`enrich-title:${book.id}`}
              placeholder="Title"
              defaultValue={state.query.title}
              onTextChanged={(change) =>
                dispatch({
                  type: "SET_QUERY_FIELD",
                  field: "title",
                  value: change.text,
                })
              }
              layout={{ flex: 1 }}
            />
          </View>

          <View
            style={{
              background: theme.windowBg,
              borderColor: theme.border,
              cornerRadius: 6,
            }}
            layout={{
              flex: 2,
              height: 28,
              paddingHorizontal: 8,
              justifyContent: "center",
              borderWidth: 1,
            }}
          >
            <TextInput
              key={`enrich-author:${book.id}`}
              placeholder="Author"
              defaultValue={state.query.author}
              onTextChanged={(change) =>
                dispatch({
                  type: "SET_QUERY_FIELD",
                  field: "author",
                  value: change.text,
                })
              }
              layout={{ flex: 1 }}
            />
          </View>

          <View
            style={{
              background: theme.windowBg,
              borderColor: theme.border,
              cornerRadius: 6,
            }}
            layout={{
              flex: 1,
              height: 28,
              paddingHorizontal: 8,
              justifyContent: "center",
              borderWidth: 1,
            }}
          >
            <TextInput
              key={`enrich-isbn:${book.id}`}
              placeholder="ISBN"
              defaultValue={state.query.isbn}
              onTextChanged={(change) =>
                dispatch({
                  type: "SET_QUERY_FIELD",
                  field: "isbn",
                  value: change.text,
                })
              }
              layout={{ flex: 1 }}
            />
          </View>

          {isDesktopSupported() ? (
            <Button
              title={state.searching ? "Searching…" : "Search"}
              symbolName="magnifyingglass"
              size="small"
              disabled={!canSearch}
              onPress={handleRunSearch}
            />
          ) : null}
        </View>

        <View style={{ background: theme.divider }} layout={{ height: 1 }} />

        {/* Results + Details Split */}
        <View layout={{ flex: 1, flexDirection: "row" }}>
          {/* Candidate List */}
          <View layout={{ flex: 1, flexDirection: "column" }}>
            {state.searching ? (
              <View
                layout={{
                  flex: 1,
                  justifyContent: "center",
                  alignItems: "center",
                  gap: 10,
                  padding: 24,
                }}
              >
                {isDesktopSupported() ? (
                  <ProgressIndicator
                    variant="spinner"
                    indeterminate
                    accessibilityLabel="Searching metadata providers"
                  />
                ) : null}
                <Text fontSize={13} color={theme.textSecondary}>
                  Querying Open Library & Google Books…
                </Text>
              </View>
            ) : state.candidates.length === 0 ? (
              <View
                layout={{
                  flex: 1,
                  justifyContent: "center",
                  alignItems: "center",
                  padding: 24,
                  gap: 6,
                }}
              >
                <Text
                  fontSize={14}
                  fontWeight="semibold"
                  color={theme.textPrimary}
                >
                  {state.hasSearched
                    ? "No Metadata Candidates found"
                    : "Enter a title, author, or ISBN"}
                </Text>
                <Text
                  fontSize={12}
                  color={theme.textSecondary}
                  textAlign="center"
                >
                  Try adjusting the title or removing the ISBN to broaden the
                  search.
                </Text>
              </View>
            ) : (
              <ScrollView layout={{ flex: 1 }}>
                <ScrollViewContent layout={{ padding: 12, gap: 8 }}>
                  {state.candidates.map((candidate, index) => (
                    <CandidateRow
                      key={`${candidate.source}:${candidate.title}:${index}`}
                      candidate={candidate}
                      selected={state.selectedIndex === index}
                      onSelect={() =>
                        dispatch({ type: "SELECT_CANDIDATE", index })
                      }
                      theme={theme}
                    />
                  ))}
                </ScrollViewContent>
              </ScrollView>
            )}
          </View>

          <View
            style={{ background: theme.divider }}
            layout={{ width: 1, flexShrink: 0 }}
          />

          {/* Selected Candidate Preview & Field Toggles */}
          <View
            style={{ background: theme.sidebarBg }}
            layout={{ width: 320, flexShrink: 0, flexDirection: "column" }}
          >
            {selectedCandidate === null ? (
              <View
                layout={{
                  flex: 1,
                  justifyContent: "center",
                  alignItems: "center",
                  padding: 20,
                }}
              >
                <Text fontSize={12} color={theme.textTertiary} textAlign="center">
                  Select a Metadata Candidate on the left to preview fields and
                  Cover.
                </Text>
              </View>
            ) : (
              <ScrollView layout={{ flex: 1 }}>
                <ScrollViewContent layout={{ padding: 14, gap: 12 }}>
                  <View layout={{ flexDirection: "row", gap: 10 }}>
                    <CandidateCoverPreview
                      coverUrl={selectedCandidate.coverUrl}
                      width={72}
                      height={108}
                      theme={theme}
                    />
                    <View layout={{ flex: 1, gap: 4 }}>
                      <Text
                        fontSize={13}
                        fontWeight="semibold"
                        color={theme.textPrimary}
                        numberOfLines={3}
                      >
                        {selectedCandidate.title}
                      </Text>
                      {selectedCandidate.authors.length > 0 ? (
                        <Text
                          fontSize={12}
                          color={theme.textSecondary}
                          numberOfLines={2}
                        >
                          {selectedCandidate.authors.join(", ")}
                        </Text>
                      ) : null}
                      {selectedCandidate.publisher !== undefined ? (
                        <Text
                          fontSize={11}
                          color={theme.textTertiary}
                          numberOfLines={1}
                        >
                          {selectedCandidate.publisher}
                        </Text>
                      ) : null}
                      {selectedCandidate.publishedDate !== undefined ? (
                        <Text
                          fontSize={11}
                          color={theme.textTertiary}
                          numberOfLines={1}
                        >
                          {selectedCandidate.publishedDate}
                        </Text>
                      ) : null}
                      {selectedCandidate.isbn !== undefined ? (
                        <Text
                          fontSize={11}
                          color={theme.textTertiary}
                          numberOfLines={1}
                        >
                          {`ISBN ${selectedCandidate.isbn}`}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {selectedCandidate.description !== undefined ? (
                    <Text
                      fontSize={12}
                      color={theme.textSecondary}
                      numberOfLines={5}
                    >
                      {selectedCandidate.description}
                    </Text>
                  ) : null}

                  {selectedCandidate.tags.length > 0 ? (
                    <View
                      layout={{
                        flexDirection: "row",
                        flexWrap: "wrap",
                        gap: 4,
                      }}
                    >
                      {selectedCandidate.tags.slice(0, 8).map((tag) => (
                        <View
                          key={tag}
                          style={{ background: theme.tagBg, cornerRadius: 4 }}
                          layout={{ paddingHorizontal: 6, paddingVertical: 2 }}
                        >
                          <Text fontSize={10} color={theme.tagText}>
                            {tag}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  <View
                    style={{ background: theme.divider }}
                    layout={{ height: 1 }}
                  />

                  <View layout={{ gap: 6 }}>
                    <Text
                      fontSize={11}
                      fontWeight="semibold"
                      color={theme.textSecondary}
                    >
                      FIELDS TO APPLY
                    </Text>
                    {FIELD_LABELS.map(({ key, label }) => {
                      const available = fieldHasValue(selectedCandidate, key);
                      return isDesktopSupported() ? (
                        <Checkbox
                          key={key}
                          label={available ? label : `${label} (unavailable)`}
                          checked={available && state.fields[key]}
                          disabled={!available}
                          size="small"
                          onChange={() =>
                            dispatch({ type: "TOGGLE_FIELD", field: key })
                          }
                        />
                      ) : null;
                    })}
                  </View>
                </ScrollViewContent>
              </ScrollView>
            )}
          </View>
        </View>

        <View style={{ background: theme.divider }} layout={{ height: 1 }} />

        {/* Footer */}
        <View
          style={{ background: theme.surfaceBg }}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingVertical: 10,
            gap: 10,
          }}
        >
          <View layout={{ flex: 1 }}>
            {state.error !== null ? (
              <Text fontSize={12} color={theme.dangerText} numberOfLines={2}>
                {state.error}
              </Text>
            ) : null}
          </View>

          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {state.applying && isDesktopSupported() ? (
              <ProgressIndicator
                variant="spinner"
                indeterminate
                size="small"
                accessibilityLabel="Applying metadata"
              />
            ) : null}
            {isDesktopSupported() ? (
              <>
                <Button
                  title="Cancel"
                  disabled={state.applying}
                  onPress={() => dispatch({ type: "CLOSE" })}
                />
                <Button
                  title={state.applying ? "Applying…" : "Apply Metadata"}
                  variant="default"
                  disabled={!canApply}
                  onPress={handleApply}
                />
              </>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}
