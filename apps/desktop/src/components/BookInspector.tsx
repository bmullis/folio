import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Book,
  CollectionFacet,
  ReadingStatus,
  UpdateBookInput,
} from "@folio/schema";
import {
  Button,
  Checkbox,
  DesktopDialog,
  ProgressIndicator,
  SegmentedControl,
  isDesktopSupported,
} from "nitro-ui-desktop";
import {
  ScrollView,
  ScrollViewContent,
  Text,
  TextInput,
  View,
  type TextInputRef,
  type ViewRef,
} from "nitro-ui-renderer";
import {
  addTagToDraft,
  buildUpdateBookDiff,
  createBookDraft,
  formatBytes,
  removeTagFromDraft,
  toggleCollectionInDraft,
  type BookDraft,
} from "../state/inspector-state";
import type { FormattedSyncError } from "../state/kindle-highlights-state";
import {
  formatProgressPercent,
  getReadableFormats,
  type ReaderFormat,
} from "../state/reader-state";
import { BookCover } from "./BookCover";
import { getReadingStatusBadge, type FolioTheme } from "./theme";

export interface BookInspectorProps {
  readonly book: Book;
  readonly coverUrl: string;
  readonly collections: readonly CollectionFacet[];
  readonly isPrimaryDefaultButton: boolean;
  readonly onSave: (
    bookId: number,
    input: UpdateBookInput,
  ) => Promise<{ readonly ok: boolean; readonly message?: string }>;
  readonly onDelete: (
    bookId: number,
  ) => Promise<{ readonly ok: boolean; readonly message?: string }>;
  readonly onSyncToKindle: (
    bookId: number,
  ) => Promise<{ readonly ok: boolean; readonly error?: FormattedSyncError }>;
  readonly onUnsyncFromKindle: (
    bookId: number,
  ) => Promise<{ readonly ok: boolean; readonly error?: FormattedSyncError }>;
  readonly onOpenKindleSettings: () => void;
  readonly onOpenEnrichment: (book: Book) => void;
  readonly onReadBook: (book: Book, format: ReaderFormat) => void;
  readonly onCreateCollection: () => void;
  readonly onClose: () => void;
  readonly theme: FolioTheme;
}

const READING_STATUS_SEGMENTS: ReadonlyArray<{
  readonly id: ReadingStatus;
  readonly label: string;
}> = [
  { id: "unread", label: "Unread" },
  { id: "reading", label: "Reading" },
  { id: "finished", label: "Finished" },
];

const STAR_RATINGS = [1, 2, 3, 4, 5] as const;

export function BookInspector({
  book,
  coverUrl,
  collections,
  isPrimaryDefaultButton,
  onSave,
  onDelete,
  onSyncToKindle,
  onUnsyncFromKindle,
  onOpenKindleSettings,
  onOpenEnrichment,
  onReadBook,
  onCreateCollection,
  onClose,
  theme,
}: BookInspectorProps) {
  const containerRef = useRef<ViewRef | null>(null);
  const tagInputRef = useRef<TextInputRef | null>(null);
  const activeBookIdRef = useRef(book.id);
  const actionSeqRef = useRef(0);
  const syncSeqRef = useRef(0);
  activeBookIdRef.current = book.id;

  const [draft, setDraft] = useState<BookDraft>(() => createBookDraft(book));
  const [draftRevision, setDraftRevision] = useState(0);
  const [newTagText, setNewTagText] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<FormattedSyncError | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly isError: boolean;
    readonly text: string;
  } | null>(null);

  // Sync draft whenever the inspected book or its server updatedAt changes
  useEffect(() => {
    setDraft(createBookDraft(book));
    setDraftRevision((r) => r + 1);
    setFeedback(null);
  }, [book.id, book.updatedAt]);

  // Clear tag input and in-flight state when switching to a different Book
  useEffect(() => {
    actionSeqRef.current += 1;
    syncSeqRef.current += 1;
    setSaving(false);
    setDeleting(false);
    setSyncing(false);
    setSyncError(null);
    setNewTagText("");
    tagInputRef.current?.setText("");
  }, [book.id]);

  const diff = useMemo(() => buildUpdateBookDiff(book, draft), [book, draft]);
  const statusBadge = getReadingStatusBadge(book.readingStatus, theme.isDark);
  const readableFormats = useMemo(
    () => getReadableFormats(book.formats),
    [book.formats],
  );
  const inputKeyPrefix = `${book.id}:${book.updatedAt}:${draftRevision}`;

  const readingStatusIndex = READING_STATUS_SEGMENTS.findIndex(
    (s) => s.id === draft.readingStatus,
  );

  const handleSave = async () => {
    if (diff.error !== null) {
      setFeedback({ isError: true, text: diff.error });
      return;
    }
    if (!diff.hasChanges) return;

    const targetBookId = book.id;
    const reqSeq = ++actionSeqRef.current;
    setSaving(true);
    setFeedback(null);
    const result = await onSave(targetBookId, diff.input);
    if (
      actionSeqRef.current !== reqSeq ||
      activeBookIdRef.current !== targetBookId
    ) {
      return;
    }
    setSaving(false);
    if (result.ok) {
      setFeedback({ isError: false, text: "Saved changes." });
    } else {
      setFeedback({
        isError: true,
        text: result.message ?? "Could not save changes.",
      });
    }
  };

  const handleReset = () => {
    setDraft(createBookDraft(book));
    setDraftRevision((r) => r + 1);
    setNewTagText("");
    tagInputRef.current?.setText("");
    setFeedback(null);
  };

  const handleAddTag = () => {
    const trimmed = newTagText.trim();
    if (trimmed.length === 0) return;
    setDraft((prev) => addTagToDraft(prev, trimmed));
    setNewTagText("");
    tagInputRef.current?.setText("");
  };

  const handleToggleKindleSync = async () => {
    const targetBookId = book.id;
    const reqSeq = ++syncSeqRef.current;
    setSyncing(true);
    setSyncError(null);
    setFeedback(null);

    const result = book.syncedToKindle
      ? await onUnsyncFromKindle(targetBookId)
      : await onSyncToKindle(targetBookId);

    if (
      syncSeqRef.current !== reqSeq ||
      activeBookIdRef.current !== targetBookId
    ) {
      return;
    }

    setSyncing(false);
    if (result.ok) {
      setFeedback({
        isError: false,
        text: book.syncedToKindle
          ? "Removed Book from Kindle."
          : "Sent Book to Kindle.",
      });
    } else if (result.error !== undefined) {
      setSyncError(result.error);
    }
  };

  const handleDelete = async () => {
    const targetBookId = book.id;
    const reqSeq = ++actionSeqRef.current;
    if (isDesktopSupported()) {
      const choice = await DesktopDialog.showMessageBox({
        title: `Delete "${book.title}"?`,
        message:
          "This removes the Book, its managed ebook files, and Cover from your Folio Library. This cannot be undone.",
        style: "critical",
        buttons: ["Delete Book", "Cancel"],
        parentView: containerRef.current ?? undefined,
      });
      if (
        actionSeqRef.current !== reqSeq ||
        activeBookIdRef.current !== targetBookId
      ) {
        return;
      }
      if (choice.buttonIndex !== 0) {
        return;
      }
    }

    setDeleting(true);
    setFeedback(null);
    const result = await onDelete(targetBookId);
    if (
      actionSeqRef.current !== reqSeq ||
      activeBookIdRef.current !== targetBookId
    ) {
      return;
    }
    setDeleting(false);
    if (!result.ok) {
      setFeedback({
        isError: true,
        text: result.message ?? "Could not delete Book.",
      });
    }
  };

  return (
    <View
      ref={containerRef}
      style={{ background: theme.sidebarBg }}
      layout={{
        width: 356,
        flexShrink: 0,
        flexDirection: "column",
      }}
    >
      {/* Inspector Header */}
      <View
        style={{ background: theme.surfaceBg }}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 14,
          paddingVertical: 10,
          gap: 8,
        }}
      >
        <Text fontSize={14} fontWeight="semibold" color={theme.textPrimary}>
          Inspector
        </Text>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {isDesktopSupported() ? (
            <>
              <Button
                title="Fetch Metadata"
                symbolName="sparkles"
                size="small"
                disabled={syncing || saving || deleting}
                onPress={() => onOpenEnrichment(book)}
              />
              <Button
                symbolName="xmark"
                variant="borderless"
                size="small"
                accessibilityLabel="Close inspector"
                tooltip="Close inspector"
                onPress={onClose}
              />
            </>
          ) : null}
        </View>
      </View>

      <View
        style={{ background: theme.divider }}
        layout={{ height: 1, flexShrink: 0 }}
      />

      {/* Scrollable Body */}
      <ScrollView layout={{ flex: 1 }}>
        <ScrollViewContent layout={{ padding: 14, gap: 14 }}>
          {/* Cover + Overview */}
          <View layout={{ flexDirection: "row", gap: 12 }}>
            <BookCover
              book={book}
              coverUrl={coverUrl}
              width={86}
              height={128}
              cornerRadius={7}
            />
            <View layout={{ flex: 1, gap: 6 }}>
              <Text
                fontSize={14}
                fontWeight="semibold"
                color={theme.textPrimary}
                numberOfLines={3}
              >
                {book.title}
              </Text>
              <Text fontSize={12} color={theme.textSecondary} numberOfLines={2}>
                {book.authors.length > 0
                  ? book.authors.join(", ")
                  : "Unknown Author"}
              </Text>

              <View
                layout={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 6,
                  marginTop: 2,
                }}
              >
                <View
                  style={{ background: statusBadge.bg, cornerRadius: 5 }}
                  layout={{ paddingHorizontal: 6, paddingVertical: 2 }}
                >
                  <Text
                    fontSize={10}
                    fontWeight="medium"
                    color={statusBadge.fg}
                  >
                    {statusBadge.label}
                  </Text>
                </View>

                <View
                  style={{
                    background: book.syncedToKindle
                      ? theme.successBg
                      : theme.tagBg,
                    cornerRadius: 5,
                  }}
                  layout={{ paddingHorizontal: 6, paddingVertical: 2 }}
                >
                  <Text
                    fontSize={10}
                    fontWeight="medium"
                    color={
                      book.syncedToKindle ? theme.successText : theme.tagText
                    }
                  >
                    {book.syncedToKindle ? "Synced to Kindle" : "Not Synced"}
                  </Text>
                </View>

                {book.readingProgress !== undefined &&
                book.readingProgress !== null ? (
                  <View
                    style={{
                      background: theme.accentMuted,
                      cornerRadius: 5,
                    }}
                    layout={{ paddingHorizontal: 6, paddingVertical: 2 }}
                  >
                    <Text
                      fontSize={10}
                      fontWeight="medium"
                      color={theme.accent}
                    >
                      {`${formatProgressPercent(book.readingProgress.percent)} read`}
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* Formats list */}
              {book.formats.length > 0 ? (
                <View
                  layout={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 4,
                    marginTop: 2,
                  }}
                >
                  {book.formats.map((fmt) => (
                    <View
                      key={fmt.id}
                      style={{
                        background: theme.elevatedBg,
                        borderColor: theme.border,
                        cornerRadius: 4,
                      }}
                      layout={{
                        paddingHorizontal: 6,
                        paddingVertical: 2,
                        borderWidth: 1,
                      }}
                    >
                      <Text fontSize={10} color={theme.textSecondary}>
                        {`${fmt.format.toUpperCase()} · ${formatBytes(fmt.sizeBytes)}`}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text fontSize={11} color={theme.textTertiary}>
                  No ebook files attached
                </Text>
              )}
            </View>
          </View>

          <View style={{ background: theme.divider }} layout={{ height: 1 }} />

          {/* Built-in Reader Actions */}
          {readableFormats.hasEpub || readableFormats.hasPdf ? (
            <>
              <View layout={{ gap: 8 }}>
                <View
                  layout={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text
                    fontSize={11}
                    fontWeight="semibold"
                    color={theme.textSecondary}
                  >
                    READER
                  </Text>
                  {book.readingProgress !== undefined &&
                  book.readingProgress !== null ? (
                    <Text fontSize={11} color={theme.textSecondary}>
                      {`${formatProgressPercent(book.readingProgress.percent)} (${book.readingProgress.format.toUpperCase()})`}
                    </Text>
                  ) : null}
                </View>
                {isDesktopSupported() ? (
                  <View layout={{ flexDirection: "row", gap: 8 }}>
                    {readableFormats.hasEpub ? (
                      <Button
                        title="Read EPUB"
                        symbolName="book.pages"
                        size="small"
                        disabled={saving || deleting}
                        onPress={() => onReadBook(book, "epub")}
                      />
                    ) : null}
                    {readableFormats.hasPdf ? (
                      <Button
                        title="Read PDF"
                        symbolName="doc.richtext"
                        size="small"
                        disabled={saving || deleting}
                        onPress={() => onReadBook(book, "pdf")}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
              <View
                style={{ background: theme.divider }}
                layout={{ height: 1 }}
              />
            </>
          ) : null}

          {/* Kindle Sync Controls */}
          <View layout={{ gap: 8 }}>
            <Text fontSize={11} fontWeight="semibold" color={theme.textSecondary}>
              KINDLE SYNC
            </Text>

            <View
              layout={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              {isDesktopSupported() ? (
                <Button
                  title={
                    syncing
                      ? book.syncedToKindle
                        ? "Removing…"
                        : "Sending…"
                      : book.syncedToKindle
                        ? "Remove from Kindle"
                        : "Send to Kindle"
                  }
                  symbolName={
                    book.syncedToKindle
                      ? "xmark.circle"
                      : "paperplane"
                  }
                  size="small"
                  disabled={
                    syncing ||
                    saving ||
                    deleting ||
                    (!book.syncedToKindle && book.formats.length === 0)
                  }
                  onPress={() => {
                    void handleToggleKindleSync();
                  }}
                />
              ) : null}

              {syncing && isDesktopSupported() ? (
                <ProgressIndicator
                  variant="spinner"
                  indeterminate
                  size="small"
                  accessibilityLabel={
                    book.syncedToKindle
                      ? "Removing book from Kindle"
                      : "Sending book to Kindle"
                  }
                />
              ) : null}
            </View>

            {book.syncedToKindle && book.kindleRemotePath !== null ? (
              <Text
                fontSize={11}
                color={theme.textTertiary}
                numberOfLines={1}
              >
                {book.kindleRemotePath}
              </Text>
            ) : null}

            {syncError !== null ? (
              <View
                style={{
                  background: theme.dangerBg,
                  borderColor: theme.dangerBorder,
                  cornerRadius: 6,
                }}
                layout={{ padding: 10, gap: 4, borderWidth: 1 }}
              >
                <Text
                  fontSize={11}
                  fontWeight="semibold"
                  color={theme.dangerText}
                >
                  {syncError.title}
                </Text>
                <Text fontSize={11} color={theme.dangerText}>
                  {syncError.message}
                </Text>
                {syncError.hint !== null ? (
                  <Text fontSize={11} color={theme.textSecondary}>
                    {syncError.hint}
                  </Text>
                ) : null}
                {isDesktopSupported() ? (
                  <View layout={{ flexDirection: "row", marginTop: 2 }}>
                    <Button
                      title="Open Kindle Settings"
                      variant="inline"
                      size="small"
                      onPress={onOpenKindleSettings}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          <View style={{ background: theme.divider }} layout={{ height: 1 }} />

          {/* Reading Status */}
          <View layout={{ gap: 6 }}>
            <Text fontSize={11} fontWeight="semibold" color={theme.textSecondary}>
              READING STATUS
            </Text>
            {isDesktopSupported() ? (
              <SegmentedControl
                segments={READING_STATUS_SEGMENTS.map((s) => ({
                  id: s.id,
                  label: s.label,
                }))}
                selectedIndex={readingStatusIndex >= 0 ? readingStatusIndex : 0}
                size="small"
                accessibilityLabel="Reading status"
                onSelect={(_index, id) => {
                  if (id === "unread" || id === "reading" || id === "finished") {
                    setDraft((prev) => ({ ...prev, readingStatus: id }));
                  }
                }}
              />
            ) : null}
          </View>

          {/* Rating */}
          <View layout={{ gap: 6 }}>
            <Text fontSize={11} fontWeight="semibold" color={theme.textSecondary}>
              RATING
            </Text>
            <View
              layout={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              {isDesktopSupported()
                ? STAR_RATINGS.map((star) => {
                    const active = draft.rating !== null && star <= draft.rating;
                    return (
                      <Button
                        key={star}
                        symbolName={active ? "star.fill" : "star"}
                        variant="borderless"
                        size="small"
                        tintColor={active ? theme.accent : theme.textTertiary}
                        accessibilityLabel={`Rate ${star} ${star === 1 ? "star" : "stars"}`}
                        onPress={() =>
                          setDraft((prev) => ({
                            ...prev,
                            rating: prev.rating === star ? null : star,
                          }))
                        }
                      />
                    );
                  })
                : null}
              {draft.rating !== null && isDesktopSupported() ? (
                <Button
                  title="Clear"
                  variant="borderless"
                  size="small"
                  tintColor={theme.textSecondary}
                  onPress={() => setDraft((prev) => ({ ...prev, rating: null }))}
                />
              ) : null}
            </View>
          </View>

          {/* Title */}
          <FieldGroup label="TITLE" theme={theme}>
            <StyledInputBox theme={theme}>
              <TextInput
                key={`${inputKeyPrefix}:title`}
                defaultValue={draft.title}
                placeholder="Book title"
                onTextChanged={(change) =>
                  setDraft((prev) => ({ ...prev, title: change.text }))
                }
                layout={{ flex: 1 }}
              />
            </StyledInputBox>
          </FieldGroup>

          {/* Authors */}
          <FieldGroup label="AUTHORS (COMMA-SEPARATED)" theme={theme}>
            <StyledInputBox theme={theme}>
              <TextInput
                key={`${inputKeyPrefix}:authors`}
                defaultValue={draft.authorsText}
                placeholder="Author One, Author Two"
                onTextChanged={(change) =>
                  setDraft((prev) => ({ ...prev, authorsText: change.text }))
                }
                layout={{ flex: 1 }}
              />
            </StyledInputBox>
          </FieldGroup>

          {/* Series + Series Index */}
          <View layout={{ flexDirection: "row", gap: 8 }}>
            <View layout={{ flex: 2 }}>
              <FieldGroup label="SERIES" theme={theme}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    key={`${inputKeyPrefix}:series`}
                    defaultValue={draft.series}
                    placeholder="Series name"
                    onTextChanged={(change) =>
                      setDraft((prev) => ({ ...prev, series: change.text }))
                    }
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </FieldGroup>
            </View>
            <View layout={{ flex: 1 }}>
              <FieldGroup label="INDEX" theme={theme}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    key={`${inputKeyPrefix}:seriesIndex`}
                    defaultValue={draft.seriesIndexText}
                    placeholder="#"
                    onTextChanged={(change) =>
                      setDraft((prev) => ({
                        ...prev,
                        seriesIndexText: change.text,
                      }))
                    }
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </FieldGroup>
            </View>
          </View>

          {/* Publisher + Published Date */}
          <View layout={{ flexDirection: "row", gap: 8 }}>
            <View layout={{ flex: 3 }}>
              <FieldGroup label="PUBLISHER" theme={theme}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    key={`${inputKeyPrefix}:publisher`}
                    defaultValue={draft.publisher}
                    placeholder="Publisher"
                    onTextChanged={(change) =>
                      setDraft((prev) => ({ ...prev, publisher: change.text }))
                    }
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </FieldGroup>
            </View>
            <View layout={{ flex: 2 }}>
              <FieldGroup label="PUBLISHED" theme={theme}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    key={`${inputKeyPrefix}:publishedDate`}
                    defaultValue={draft.publishedDate}
                    placeholder="YYYY"
                    onTextChanged={(change) =>
                      setDraft((prev) => ({
                        ...prev,
                        publishedDate: change.text,
                      }))
                    }
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </FieldGroup>
            </View>
          </View>

          {/* ISBN */}
          <FieldGroup label="ISBN" theme={theme}>
            <StyledInputBox theme={theme}>
              <TextInput
                key={`${inputKeyPrefix}:isbn`}
                defaultValue={draft.isbn}
                placeholder="ISBN-10 or ISBN-13"
                onTextChanged={(change) =>
                  setDraft((prev) => ({ ...prev, isbn: change.text }))
                }
                layout={{ flex: 1 }}
              />
            </StyledInputBox>
          </FieldGroup>

          {/* Description */}
          <FieldGroup label="DESCRIPTION" theme={theme}>
            <View
              style={{
                background: theme.windowBg,
                borderColor: theme.border,
                cornerRadius: 6,
              }}
              layout={{
                height: 92,
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderWidth: 1,
              }}
            >
              <TextInput
                key={`${inputKeyPrefix}:description`}
                multiline
                defaultValue={draft.description}
                placeholder="Book synopsis or notes…"
                onTextChanged={(change) =>
                  setDraft((prev) => ({ ...prev, description: change.text }))
                }
                layout={{ flex: 1 }}
              />
            </View>
          </FieldGroup>

          {/* Tags */}
          <FieldGroup label="TAGS" theme={theme}>
            <View
              layout={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 6,
                marginBottom: 4,
              }}
            >
              {draft.tags.length === 0 ? (
                <Text fontSize={12} color={theme.textTertiary}>
                  No tags yet
                </Text>
              ) : (
                draft.tags.map((tag) => (
                  <View
                    key={tag}
                    style={{
                      background: theme.tagBg,
                      cornerRadius: 6,
                    }}
                    layout={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingLeft: 8,
                      paddingRight: 4,
                      paddingVertical: 2,
                      gap: 2,
                    }}
                  >
                    <Text fontSize={11} color={theme.tagText}>
                      {tag}
                    </Text>
                    {isDesktopSupported() ? (
                      <Button
                        symbolName="xmark"
                        variant="borderless"
                        size="mini"
                        tintColor={theme.textSecondary}
                        accessibilityLabel={`Remove tag ${tag}`}
                        onPress={() =>
                          setDraft((prev) => removeTagFromDraft(prev, tag))
                        }
                      />
                    ) : null}
                  </View>
                ))
              )}
            </View>

            <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View layout={{ flex: 1 }}>
                <StyledInputBox theme={theme}>
                  <TextInput
                    ref={tagInputRef}
                    placeholder="Add tag…"
                    defaultValue={newTagText}
                    onTextChanged={(change) => setNewTagText(change.text)}
                    layout={{ flex: 1 }}
                  />
                </StyledInputBox>
              </View>
              {isDesktopSupported() ? (
                <Button
                  title="Add"
                  size="small"
                  disabled={newTagText.trim().length === 0}
                  onPress={handleAddTag}
                />
              ) : null}
            </View>
          </FieldGroup>

          {/* Collections */}
          <FieldGroup label="COLLECTIONS" theme={theme}>
            {collections.length === 0 ? (
              <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text fontSize={12} color={theme.textTertiary}>
                  No Collections yet.
                </Text>
                {isDesktopSupported() ? (
                  <Button
                    title="New Collection"
                    size="small"
                    variant="inline"
                    onPress={onCreateCollection}
                  />
                ) : null}
              </View>
            ) : (
              <View layout={{ gap: 6 }}>
                {collections.map((col) => {
                  const checked = draft.collectionIds.includes(col.id);
                  return isDesktopSupported() ? (
                    <Checkbox
                      key={col.id}
                      label={col.name}
                      checked={checked}
                      size="small"
                      onChange={() =>
                        setDraft((prev) =>
                          toggleCollectionInDraft(prev, col.id),
                        )
                      }
                    />
                  ) : null;
                })}
              </View>
            )}
          </FieldGroup>
        </ScrollViewContent>
      </ScrollView>

      <View
        style={{ background: theme.divider }}
        layout={{ height: 1, flexShrink: 0 }}
      />

      {/* Footer Save / Delete */}
      <View
        style={{ background: theme.surfaceBg }}
        layout={{
          paddingHorizontal: 14,
          paddingVertical: 10,
          gap: 8,
        }}
      >
        {diff.error !== null ? (
          <Text fontSize={11} color={theme.dangerText} numberOfLines={2}>
            {diff.error}
          </Text>
        ) : feedback !== null ? (
          <Text
            fontSize={11}
            color={feedback.isError ? theme.dangerText : theme.successText}
            numberOfLines={2}
          >
            {feedback.text}
          </Text>
        ) : null}

        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          {isDesktopSupported() ? (
            <Button
              title={deleting ? "Deleting…" : "Delete…"}
              variant="destructive"
              size="small"
              disabled={syncing || saving || deleting}
              onPress={() => {
                void handleDelete();
              }}
            />
          ) : (
            <View />
          )}

          <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {saving && isDesktopSupported() ? (
              <ProgressIndicator
                variant="spinner"
                indeterminate
                size="small"
                accessibilityLabel="Saving book changes"
              />
            ) : null}
            {diff.hasChanges && isDesktopSupported() ? (
              <Button
                title="Reset"
                size="small"
                disabled={saving || deleting}
                onPress={handleReset}
              />
            ) : null}
            {isDesktopSupported() ? (
              <Button
                title="Save Changes"
                variant={isPrimaryDefaultButton ? "default" : "push"}
                size="small"
                disabled={
                  !diff.hasChanges ||
                  diff.error !== null ||
                  syncing ||
                  saving ||
                  deleting
                }
                onPress={() => {
                  void handleSave();
                }}
              />
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

function FieldGroup({
  label,
  theme,
  children,
}: {
  readonly label: string;
  readonly theme: FolioTheme;
  readonly children: React.ReactNode;
}) {
  return (
    <View layout={{ gap: 5 }}>
      <Text fontSize={11} fontWeight="semibold" color={theme.textSecondary}>
        {label}
      </Text>
      {children}
    </View>
  );
}

function StyledInputBox({
  theme,
  children,
}: {
  readonly theme: FolioTheme;
  readonly children: React.ReactNode;
}) {
  return (
    <View
      style={{
        background: theme.windowBg,
        borderColor: theme.border,
        cornerRadius: 6,
      }}
      layout={{
        height: 28,
        paddingHorizontal: 8,
        justifyContent: "center",
        borderWidth: 1,
      }}
    >
      {children}
    </View>
  );
}
