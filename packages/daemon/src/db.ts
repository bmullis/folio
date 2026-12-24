import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";

export type ReadingStatus = "unread" | "reading" | "finished";

export interface BookFormatRecord {
  id: number;
  bookId: number;
  format: string;
  filePath: string;
  sizeBytes: number;
  sha256: string | null;
  createdAt: string;
}

export interface BookRecord {
  id: number;
  title: string;
  sortTitle: string;
  authors: string[];
  series: string | null;
  seriesIndex: number | null;
  description: string | null;
  publisher: string | null;
  publishedDate: string | null;
  language: string | null;
  isbn: string | null;
  rating: number | null;
  readingStatus: ReadingStatus;
  coverPath: string | null;
  hasCover: boolean;
  tags: string[];
  collectionIds: number[];
  collectionNames: string[];
  formats: BookFormatRecord[];
  syncedToKindle: boolean;
  kindleRemotePath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionRecord {
  id: number;
  name: string;
  symbolName: string;
  bookCount: number;
  bookIds: number[];
  createdAt: string;
  updatedAt: string;
}

export interface HighlightRecord {
  id: number;
  bookId: number | null;
  bookTitle: string;
  author: string | null;
  clippingType: "highlight" | "note" | "bookmark";
  location: string | null;
  page: string | null;
  addedAt: string | null;
  content: string;
  fingerprint: string;
  createdAt: string;
}

export interface LibraryFacets {
  totalBooks: number;
  readingCount: number;
  unreadCount: number;
  finishedCount: number;
  syncedCount: number;
  highlightsCount: number;
  collections: Array<{
    id: number;
    name: string;
    symbolName: string;
    bookCount: number;
  }>;
  authors: Array<{ name: string; count: number }>;
  series: Array<{ name: string; count: number }>;
  tags: Array<{ name: string; count: number }>;
}

export interface ListBooksQuery {
  search?: string;
  collectionId?: number;
  tag?: string;
  author?: string;
  series?: string;
  status?: ReadingStatus;
  syncedOnly?: boolean;
  sortBy?: "title" | "authors" | "created_at" | "updated_at" | "rating" | "series";
  sortDir?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface CreateBookInput {
  title: string;
  authors?: string[];
  series?: string | null;
  seriesIndex?: number | null;
  description?: string | null;
  publisher?: string | null;
  publishedDate?: string | null;
  language?: string | null;
  isbn?: string | null;
  rating?: number | null;
  readingStatus?: ReadingStatus;
  coverPath?: string | null;
  tags?: string[];
  collectionIds?: number[];
}

export interface UpdateBookInput {
  title?: string;
  authors?: string[];
  series?: string | null;
  seriesIndex?: number | null;
  description?: string | null;
  publisher?: string | null;
  publishedDate?: string | null;
  language?: string | null;
  isbn?: string | null;
  rating?: number | null;
  readingStatus?: ReadingStatus;
  coverPath?: string | null;
  tags?: string[];
  addTags?: string[];
  removeTags?: string[];
  collectionIds?: number[];
}

function makeSortTitle(title: string): string {
  return title.replace(/^(the|a|an)\s+/i, "").trim().toLowerCase();
}

export class FolioDatabase {
  readonly db: Database;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.run("PRAGMA journal_mode = WAL;");
    this.db.run("PRAGMA foreign_keys = ON;");
    this.db.run("PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        sort_title TEXT NOT NULL,
        authors_json TEXT NOT NULL DEFAULT '[]',
        authors_text TEXT NOT NULL DEFAULT '',
        series TEXT,
        series_index REAL,
        description TEXT,
        publisher TEXT,
        published_date TEXT,
        language TEXT,
        isbn TEXT,
        rating INTEGER,
        reading_status TEXT NOT NULL DEFAULT 'unread',
        cover_path TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS book_formats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        format TEXT NOT NULL,
        file_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(book_id, format)
      );

      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE
      );

      CREATE TABLE IF NOT EXISTS book_tags (
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (book_id, tag_id)
      );

      CREATE TABLE IF NOT EXISTS collections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        symbol_name TEXT NOT NULL DEFAULT 'folder',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS collection_books (
        collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        added_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (collection_id, book_id)
      );

      CREATE TABLE IF NOT EXISTS highlights (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
        book_title TEXT NOT NULL,
        author TEXT,
        clipping_type TEXT NOT NULL DEFAULT 'highlight',
        location TEXT,
        page TEXT,
        added_at TEXT,
        content TEXT NOT NULL,
        fingerprint TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS device_sync (
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        device_name TEXT NOT NULL,
        remote_path TEXT NOT NULL,
        format TEXT NOT NULL,
        synced_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (book_id, device_name)
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
        book_id UNINDEXED,
        title,
        authors,
        series,
        description,
        tags,
        isbn
      );
    `);
  }

  private syncFtsRow(bookId: number): void {
    this.db.run("DELETE FROM books_fts WHERE book_id = ?", [bookId]);
    const row = this.db
      .query(
        `SELECT id, title, authors_text, series, description, isbn FROM books WHERE id = ?`,
      )
      .get(bookId) as {
      id: number;
      title: string;
      authors_text: string;
      series: string | null;
      description: string | null;
      isbn: string | null;
    } | null;

    if (!row) return;
    const tagRows = this.db
      .query(
        `SELECT t.name FROM tags t JOIN book_tags bt ON bt.tag_id = t.id WHERE bt.book_id = ?`,
      )
      .all(bookId) as Array<{ name: string }>;
    const tagsText = tagRows.map((r) => r.name).join(" ");

    this.db.run(
      `INSERT INTO books_fts (book_id, title, authors, series, description, tags, isbn) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.title,
        row.authors_text,
        row.series ?? "",
        row.description ?? "",
        tagsText,
        row.isbn ?? "",
      ],
    );
  }

  private setBookTags(bookId: number, tagNames: string[]): void {
    this.db.run("DELETE FROM book_tags WHERE book_id = ?", [bookId]);
    const unique = Array.from(
      new Set(tagNames.map((t) => t.trim()).filter(Boolean)),
    );
    for (const name of unique) {
      this.db.run("INSERT OR IGNORE INTO tags (name) VALUES (?)", [name]);
      const tag = this.db
        .query("SELECT id FROM tags WHERE name = ? COLLATE NOCASE")
        .get(name) as { id: number };
      this.db.run(
        "INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)",
        [bookId, tag.id],
      );
    }
  }

  private setBookCollections(bookId: number, collectionIds: number[]): void {
    this.db.run("DELETE FROM collection_books WHERE book_id = ?", [bookId]);
    for (const cid of Array.from(new Set(collectionIds))) {
      this.db.run(
        "INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)",
        [cid, bookId],
      );
    }
  }

  private hydrateBooks(rows: Array<Record<string, unknown>>): BookRecord[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => Number(r.id));
    const placeholders = ids.map(() => "?").join(",");

    const formatsByBook = new Map<number, BookFormatRecord[]>();
    for (const f of this.db
      .query(
        `SELECT id, book_id, format, file_path, size_bytes, sha256, created_at FROM book_formats WHERE book_id IN (${placeholders}) ORDER BY id ASC`,
      )
      .all(...ids) as Array<Record<string, unknown>>) {
      const bid = Number(f.book_id);
      if (!formatsByBook.has(bid)) formatsByBook.set(bid, []);
      formatsByBook.get(bid)!.push({
        id: Number(f.id),
        bookId: bid,
        format: String(f.format),
        filePath: String(f.file_path),
        sizeBytes: Number(f.size_bytes),
        sha256: f.sha256 ? String(f.sha256) : null,
        createdAt: String(f.created_at),
      });
    }

    const tagsByBook = new Map<number, string[]>();
    for (const t of this.db
      .query(
        `SELECT bt.book_id, t.name FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.book_id IN (${placeholders}) ORDER BY t.name COLLATE NOCASE ASC`,
      )
      .all(...ids) as Array<{ book_id: number; name: string }>) {
      if (!tagsByBook.has(t.book_id)) tagsByBook.set(t.book_id, []);
      tagsByBook.get(t.book_id)!.push(t.name);
    }

    const colsByBook = new Map<number, Array<{ id: number; name: string }>>();
    for (const c of this.db
      .query(
        `SELECT cb.book_id, c.id, c.name FROM collection_books cb JOIN collections c ON c.id = cb.collection_id WHERE cb.book_id IN (${placeholders}) ORDER BY c.name COLLATE NOCASE ASC`,
      )
      .all(...ids) as Array<{ book_id: number; id: number; name: string }>) {
      if (!colsByBook.has(c.book_id)) colsByBook.set(c.book_id, []);
      colsByBook.get(c.book_id)!.push({ id: c.id, name: c.name });
    }

    const syncByBook = new Map<number, string>();
    for (const s of this.db
      .query(
        `SELECT book_id, remote_path FROM device_sync WHERE book_id IN (${placeholders})`,
      )
      .all(...ids) as Array<{ book_id: number; remote_path: string }>) {
      syncByBook.set(s.book_id, s.remote_path);
    }

    return rows.map((r) => {
      const id = Number(r.id);
      let authors: string[] = [];
      try {
        authors = JSON.parse(String(r.authors_json ?? "[]"));
      } catch {
        authors = [];
      }
      const coverPath = r.cover_path ? String(r.cover_path) : null;
      const cols = colsByBook.get(id) ?? [];
      const remotePath = syncByBook.get(id) ?? null;
      return {
        id,
        title: String(r.title),
        sortTitle: String(r.sort_title),
        authors,
        series: r.series ? String(r.series) : null,
        seriesIndex:
          typeof r.series_index === "number" ? r.series_index : null,
        description: r.description ? String(r.description) : null,
        publisher: r.publisher ? String(r.publisher) : null,
        publishedDate: r.published_date ? String(r.published_date) : null,
        language: r.language ? String(r.language) : null,
        isbn: r.isbn ? String(r.isbn) : null,
        rating: typeof r.rating === "number" ? r.rating : null,
        readingStatus: (r.reading_status as ReadingStatus) ?? "unread",
        coverPath,
        hasCover: Boolean(coverPath && fs.existsSync(coverPath)),
        tags: tagsByBook.get(id) ?? [],
        collectionIds: cols.map((c) => c.id),
        collectionNames: cols.map((c) => c.name),
        formats: formatsByBook.get(id) ?? [],
        syncedToKindle: remotePath !== null,
        kindleRemotePath: remotePath,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  }

  createBook(input: CreateBookInput): BookRecord {
    const authors = (input.authors ?? ["Unknown"])
      .map((a) => a.trim())
      .filter(Boolean);
    const authorsList = authors.length > 0 ? authors : ["Unknown"];
    const now = new Date().toISOString();

    const res = this.db.run(
      `INSERT INTO books (
        title, sort_title, authors_json, authors_text, series, series_index,
        description, publisher, published_date, language, isbn, rating,
        reading_status, cover_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.title.trim() || "Untitled",
        makeSortTitle(input.title.trim() || "Untitled"),
        JSON.stringify(authorsList),
        authorsList.join(", "),
        input.series ?? null,
        input.seriesIndex ?? null,
        input.description ?? null,
        input.publisher ?? null,
        input.publishedDate ?? null,
        input.language ?? null,
        input.isbn ?? null,
        input.rating ?? null,
        input.readingStatus ?? "unread",
        input.coverPath ?? null,
        now,
        now,
      ],
    );

    const bookId = Number(res.lastInsertRowid);
    if (input.tags?.length) this.setBookTags(bookId, input.tags);
    if (input.collectionIds?.length) {
      this.setBookCollections(bookId, input.collectionIds);
    }
    this.syncFtsRow(bookId);
    return this.getBook(bookId)!;
  }

  getBook(id: number): BookRecord | null {
    const row = this.db
      .query("SELECT * FROM books WHERE id = ?")
      .get(id) as Record<string, unknown> | null;
    if (!row) return null;
    return this.hydrateBooks([row])[0] ?? null;
  }

  listBooks(query: ListBooksQuery = {}): BookRecord[] {
    const where: string[] = [];
    const params: (string | number)[] = [];

    if (query.search?.trim()) {
      const tokens = query.search
        .trim()
        .split(/\s+/)
        .map((t) => `"${t.replace(/"/g, "")}"*`)
        .join(" ");
      where.push(`b.id IN (SELECT book_id FROM books_fts WHERE books_fts MATCH ?)`);
      params.push(tokens);
    }

    if (typeof query.collectionId === "number") {
      where.push(
        `b.id IN (SELECT book_id FROM collection_books WHERE collection_id = ?)`,
      );
      params.push(query.collectionId);
    }

    if (query.tag?.trim()) {
      where.push(
        `b.id IN (SELECT bt.book_id FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE t.name = ? COLLATE NOCASE)`,
      );
      params.push(query.tag.trim());
    }

    if (query.author?.trim()) {
      where.push(`b.authors_text LIKE ?`);
      params.push(`%${query.author.trim()}%`);
    }

    if (query.series?.trim()) {
      where.push(`b.series = ? COLLATE NOCASE`);
      params.push(query.series.trim());
    }

    if (query.status) {
      where.push(`b.reading_status = ?`);
      params.push(query.status);
    }

    if (query.syncedOnly) {
      where.push(`b.id IN (SELECT book_id FROM device_sync)`);
    }

    const sortColumnMap: Record<string, string> = {
      title: "b.sort_title",
      authors: "b.authors_text",
      created_at: "b.created_at",
      updated_at: "b.updated_at",
      rating: "COALESCE(b.rating, -1)",
      series: "COALESCE(b.series, 'zzzzz'), COALESCE(b.series_index, 0)",
    };
    const sortCol = sortColumnMap[query.sortBy ?? "updated_at"] ?? "b.updated_at";
    const sortDir = query.sortDir === "asc" ? "ASC" : "DESC";
    const limit = Math.min(Math.max(query.limit ?? 500, 1), 2000);
    const offset = Math.max(query.offset ?? 0, 0);

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const sql = `SELECT b.* FROM books b ${whereSql} ORDER BY ${sortCol} ${sortDir}, b.id DESC LIMIT ? OFFSET ?`;
    const rows = this.db
      .query(sql)
      .all(...params, limit, offset) as Array<Record<string, unknown>>;
    return this.hydrateBooks(rows);
  }

  updateBook(id: number, input: UpdateBookInput): BookRecord {
    const existing = this.getBook(id);
    if (!existing) throw new Error(`Book id=${id} not found.`);

    const sets: string[] = [];
    const params: (string | number | null)[] = [];

    if (input.title !== undefined) {
      const clean = input.title.trim() || "Untitled";
      sets.push("title = ?", "sort_title = ?");
      params.push(clean, makeSortTitle(clean));
    }
    if (input.authors !== undefined) {
      const cleanAuthors = input.authors.map((a) => a.trim()).filter(Boolean);
      const list = cleanAuthors.length ? cleanAuthors : ["Unknown"];
      sets.push("authors_json = ?", "authors_text = ?");
      params.push(JSON.stringify(list), list.join(", "));
    }
    if (input.series !== undefined) {
      sets.push("series = ?");
      params.push(input.series);
    }
    if (input.seriesIndex !== undefined) {
      sets.push("series_index = ?");
      params.push(input.seriesIndex);
    }
    if (input.description !== undefined) {
      sets.push("description = ?");
      params.push(input.description);
    }
    if (input.publisher !== undefined) {
      sets.push("publisher = ?");
      params.push(input.publisher);
    }
    if (input.publishedDate !== undefined) {
      sets.push("published_date = ?");
      params.push(input.publishedDate);
    }
    if (input.language !== undefined) {
      sets.push("language = ?");
      params.push(input.language);
    }
    if (input.isbn !== undefined) {
      sets.push("isbn = ?");
      params.push(input.isbn);
    }
    if (input.rating !== undefined) {
      sets.push("rating = ?");
      params.push(input.rating);
    }
    if (input.readingStatus !== undefined) {
      sets.push("reading_status = ?");
      params.push(input.readingStatus);
    }
    if (input.coverPath !== undefined) {
      sets.push("cover_path = ?");
      params.push(input.coverPath);
    }

    sets.push("updated_at = ?");
    params.push(new Date().toISOString());

    this.db.run(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`, [
      ...params,
      id,
    ]);

    if (
      input.tags !== undefined ||
      input.addTags?.length ||
      input.removeTags?.length
    ) {
      const tagSet = new Set(
        input.tags !== undefined ? input.tags : existing.tags,
      );
      for (const t of input.addTags ?? []) {
        if (t.trim()) tagSet.add(t.trim());
      }
      for (const t of input.removeTags ?? []) {
        tagSet.delete(t.trim());
      }
      this.setBookTags(id, Array.from(tagSet));
    }

    if (input.collectionIds !== undefined) {
      this.setBookCollections(id, input.collectionIds);
    }

    this.syncFtsRow(id);
    return this.getBook(id)!;
  }

  deleteBook(id: number): BookRecord | null {
    const existing = this.getBook(id);
    if (!existing) return null;
    this.db.run("DELETE FROM books_fts WHERE book_id = ?", [id]);
    this.db.run("DELETE FROM books WHERE id = ?", [id]);
    return existing;
  }

  upsertFormat(
    bookId: number,
    format: string,
    filePath: string,
    sizeBytes: number,
    sha256: string | null = null,
  ): void {
    const cleanFormat = format.replace(/^\./, "").toLowerCase();
    this.db.run(
      `INSERT INTO book_formats (book_id, format, file_path, size_bytes, sha256)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(book_id, format) DO UPDATE SET
         file_path = excluded.file_path,
         size_bytes = excluded.size_bytes,
         sha256 = excluded.sha256`,
      [bookId, cleanFormat, filePath, sizeBytes, sha256],
    );
    this.db.run("UPDATE books SET updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      bookId,
    ]);
  }

  // Collections
  listCollections(): CollectionRecord[] {
    const rows = this.db
      .query(
        `SELECT id, name, symbol_name, created_at, updated_at FROM collections ORDER BY name COLLATE NOCASE ASC`,
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const id = Number(r.id);
      const bookRows = this.db
        .query(
          `SELECT book_id FROM collection_books WHERE collection_id = ? ORDER BY sort_order ASC, added_at ASC`,
        )
        .all(id) as Array<{ book_id: number }>;
      const bookIds = bookRows.map((b) => b.book_id);
      return {
        id,
        name: String(r.name),
        symbolName: String(r.symbol_name),
        bookCount: bookIds.length,
        bookIds,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  }

  createCollection(name: string, symbolName = "folder"): CollectionRecord {
    const clean = name.trim();
    if (!clean) throw new Error("Collection name cannot be empty.");
    const now = new Date().toISOString();
    this.db.run(
      `INSERT OR IGNORE INTO collections (name, symbol_name, created_at, updated_at) VALUES (?, ?, ?, ?)`,
      [clean, symbolName, now, now],
    );
    const row = this.db
      .query("SELECT id FROM collections WHERE name = ? COLLATE NOCASE")
      .get(clean) as { id: number };
    return this.listCollections().find((c) => c.id === row.id)!;
  }

  renameCollection(id: number, name: string): CollectionRecord {
    const clean = name.trim();
    if (!clean) throw new Error("Collection name cannot be empty.");
    this.db.run(
      "UPDATE collections SET name = ?, updated_at = ? WHERE id = ?",
      [clean, new Date().toISOString(), id],
    );
    const found = this.listCollections().find((c) => c.id === id);
    if (!found) throw new Error(`Collection id=${id} not found.`);
    return found;
  }

  deleteCollection(id: number): boolean {
    const res = this.db.run("DELETE FROM collections WHERE id = ?", [id]);
    return res.changes > 0;
  }

  addBooksToCollection(collectionId: number, bookIds: number[]): CollectionRecord {
    for (const bid of bookIds) {
      this.db.run(
        `INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)`,
        [collectionId, bid],
      );
    }
    this.db.run("UPDATE collections SET updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      collectionId,
    ]);
    const found = this.listCollections().find((c) => c.id === collectionId);
    if (!found) throw new Error(`Collection id=${collectionId} not found.`);
    return found;
  }

  removeBooksFromCollection(
    collectionId: number,
    bookIds: number[],
  ): CollectionRecord {
    for (const bid of bookIds) {
      this.db.run(
        `DELETE FROM collection_books WHERE collection_id = ? AND book_id = ?`,
        [collectionId, bid],
      );
    }
    this.db.run("UPDATE collections SET updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      collectionId,
    ]);
    const found = this.listCollections().find((c) => c.id === collectionId);
    if (!found) throw new Error(`Collection id=${collectionId} not found.`);
    return found;
  }

  setCollectionBooks(collectionId: number, bookIds: number[]): CollectionRecord {
    this.db.run("DELETE FROM collection_books WHERE collection_id = ?", [
      collectionId,
    ]);
    bookIds.forEach((bid, idx) => {
      this.db.run(
        `INSERT OR IGNORE INTO collection_books (collection_id, book_id, sort_order) VALUES (?, ?, ?)`,
        [collectionId, bid, idx],
      );
    });
    this.db.run("UPDATE collections SET updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      collectionId,
    ]);
    const found = this.listCollections().find((c) => c.id === collectionId);
    if (!found) throw new Error(`Collection id=${collectionId} not found.`);
    return found;
  }

  // Highlights
  upsertHighlights(
    items: Array<{
      bookId: number | null;
      bookTitle: string;
      author: string | null;
      clippingType: "highlight" | "note" | "bookmark";
      location: string | null;
      page: string | null;
      addedAt: string | null;
      content: string;
      fingerprint: string;
    }>,
  ): { inserted: number; total: number } {
    let inserted = 0;
    for (const item of items) {
      const res = this.db.run(
        `INSERT OR IGNORE INTO highlights (
          book_id, book_title, author, clipping_type, location, page, added_at, content, fingerprint
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.bookId,
          item.bookTitle,
          item.author,
          item.clippingType,
          item.location,
          item.page,
          item.addedAt,
          item.content,
          item.fingerprint,
        ],
      );
      if (res.changes > 0) inserted += 1;
    }
    return { inserted, total: items.length };
  }

  listHighlights(options: {
    bookId?: number;
    search?: string;
    limit?: number;
  } = {}): HighlightRecord[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (typeof options.bookId === "number") {
      where.push("book_id = ?");
      params.push(options.bookId);
    }
    if (options.search?.trim()) {
      where.push("(content LIKE ? OR book_title LIKE ? OR author LIKE ?)");
      const like = `%${options.search.trim()}%`;
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(Math.max(options.limit ?? 500, 1), 2000);
    const rows = this.db
      .query(
        `SELECT * FROM highlights ${whereSql} ORDER BY COALESCE(added_at, created_at) DESC, id DESC LIMIT ?`,
      )
      .all(...params, limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      bookId: typeof r.book_id === "number" ? r.book_id : null,
      bookTitle: String(r.book_title),
      author: r.author ? String(r.author) : null,
      clippingType:
        (r.clipping_type as "highlight" | "note" | "bookmark") ?? "highlight",
      location: r.location ? String(r.location) : null,
      page: r.page ? String(r.page) : null,
      addedAt: r.added_at ? String(r.added_at) : null,
      content: String(r.content),
      fingerprint: String(r.fingerprint),
      createdAt: String(r.created_at),
    }));
  }

  deleteHighlight(id: number): boolean {
    const res = this.db.run("DELETE FROM highlights WHERE id = ?", [id]);
    return res.changes > 0;
  }

  // Device sync tracking
  markBookSynced(
    bookId: number,
    deviceName: string,
    remotePath: string,
    format: string,
  ): void {
    this.db.run(
      `INSERT INTO device_sync (book_id, device_name, remote_path, format, synced_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(book_id, device_name) DO UPDATE SET
         remote_path = excluded.remote_path,
         format = excluded.format,
         synced_at = excluded.synced_at`,
      [bookId, deviceName, remotePath, format, new Date().toISOString()],
    );
  }

  clearBookSynced(bookId: number, deviceName?: string): void {
    if (deviceName) {
      this.db.run(
        "DELETE FROM device_sync WHERE book_id = ? AND device_name = ?",
        [bookId, deviceName],
      );
    } else {
      this.db.run("DELETE FROM device_sync WHERE book_id = ?", [bookId]);
    }
  }

  getFacets(): LibraryFacets {
    const counts = this.db
      .query(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN reading_status = 'reading' THEN 1 ELSE 0 END) AS reading,
          SUM(CASE WHEN reading_status = 'unread' THEN 1 ELSE 0 END) AS unread,
          SUM(CASE WHEN reading_status = 'finished' THEN 1 ELSE 0 END) AS finished
         FROM books`,
      )
      .get() as {
      total: number;
      reading: number | null;
      unread: number | null;
      finished: number | null;
    };

    const syncedRow = this.db
      .query("SELECT COUNT(DISTINCT book_id) AS c FROM device_sync")
      .get() as { c: number };
    const highlightsRow = this.db
      .query("SELECT COUNT(*) AS c FROM highlights")
      .get() as { c: number };

    const collections = this.listCollections().map((c) => ({
      id: c.id,
      name: c.name,
      symbolName: c.symbolName,
      bookCount: c.bookCount,
    }));

    const authorCounts = new Map<string, number>();
    const allAuthors = this.db
      .query("SELECT authors_json FROM books")
      .all() as Array<{ authors_json: string }>;
    for (const row of allAuthors) {
      try {
        const list = JSON.parse(row.authors_json) as string[];
        for (const a of list) {
          const clean = a.trim();
          if (clean) authorCounts.set(clean, (authorCounts.get(clean) ?? 0) + 1);
        }
      } catch {
        // ignore
      }
    }
    const authors = Array.from(authorCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    const seriesRows = this.db
      .query(
        `SELECT series AS name, COUNT(*) AS count FROM books
         WHERE series IS NOT NULL AND TRIM(series) != ''
         GROUP BY series COLLATE NOCASE
         ORDER BY count DESC, series COLLATE NOCASE ASC`,
      )
      .all() as Array<{ name: string; count: number }>;

    const tagRows = this.db
      .query(
        `SELECT t.name, COUNT(bt.book_id) AS count
         FROM tags t
         JOIN book_tags bt ON bt.tag_id = t.id
         GROUP BY t.id
         ORDER BY count DESC, t.name COLLATE NOCASE ASC`,
      )
      .all() as Array<{ name: string; count: number }>;

    return {
      totalBooks: counts.total,
      readingCount: counts.reading ?? 0,
      unreadCount: counts.unread ?? 0,
      finishedCount: counts.finished ?? 0,
      syncedCount: syncedRow.c,
      highlightsCount: highlightsRow.c,
      collections,
      authors,
      series: seriesRows,
      tags: tagRows,
    };
  }
}
