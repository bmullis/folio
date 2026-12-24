# 04: Collections & Tags management end-to-end

**What to build:** Expose full Collection curation (create, rename, delete, manual Book ordering, adding and removing Books) and Tag management through `LibraryRepo`, `LibraryService`, and the HTTP daemon, reflected accurately in Library Facets.

**Blocked by:** 02: Library CRUD, FTS5 search, and HTTP daemon health + Books API

**Status:** ready-for-agent

- [ ] HTTP daemon serves `GET /api/collections`, `POST /api/collections`, `PATCH /api/collections/:id`, `DELETE /api/collections/:id`, and endpoints to add, remove, or reorder Books in a Collection
- [ ] Updating a Book's Tags (`tags`, `addTags`, `removeTags`) updates case-insensitive Tags, FTS5 search index, and `GET /api/facets` counts
- [ ] Filtering `GET /api/books` by `collectionId` or `tag` returns the exact matching Books
- [ ] Deleting a Collection removes memberships without deleting the underlying Books
- [ ] Behavior tests verify all Collection and Tag workflows through the HTTP router seam
