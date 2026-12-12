# Architecture note

## Goal and priorities

The goal in a 4–6 hour box was a **coherent end-to-end slice**, with depth over breadth. In priority order:

1. A smooth editing loop: create, edit, autosave, reopen with formatting intact.
2. Correct, server-enforced sharing. This is where bugs would be the most serious.
3. File import that is useful for the product: turning an existing file into a document.
4. A single deployable process with no paid dependencies, plus tests on the access logic.

## Stack and why

| Layer | Choice | Reason |
|---|---|---|
| Editor | TipTap v3 (ProseMirror) | Reliable rich-text model with a schema. Gives undo/redo, lists, headings and keyboard shortcuts for free. Its schema also drops unknown or unsafe markup when content loads. |
| Frontend | React and Vite, plain CSS, hash routing | Little ceremony. No router or state library needed for three screens. |
| Backend | Express 5 | Small, familiar, and it handles errors from async route handlers. |
| Storage | SQLite through the built-in `node:sqlite` | No native build and no external service. Relational data fits ownership and sharing naturally. |
| Import | `mammoth` (docx), `marked` (md) | Mature converters that output HTML the editor can load directly. |

All of this runs as **one Node process** that serves both the API and the static client build. That keeps deployment to a single free web service and avoids CORS.

## Data model

```
users(id, email, name)                       -- seeded
sessions(token, user_id)                     -- opaque bearer tokens
documents(id, owner_id, title, content, version, created_at, updated_at)
shares(document_id, user_id, role)           -- role ∈ {viewer, editor}, PK(document_id, user_id)
```

- **Content is stored as HTML** produced by TipTap's `getHTML()`. HTML round-trips cleanly through the editor and is also what the importers produce, so there is one format everywhere. TipTap's JSON would have been the alternative, but HTML is easier to inspect and export.
- Every access check goes through one function, `loadDoc(req, need)`. It resolves the caller's access as `owner`, `editor`, `viewer` or none, and compares it against what the action requires. Documents the caller cannot access return **404**, not 403, so a document ID doesn't reveal that the document exists.

## Key decisions and tradeoffs

- **Mocked auth.** Users sign in by choosing a seeded account. The server still issues real session tokens and every route checks them, so the access logic is the same as it would be with real authentication. Only the identity check is mocked.
- **Autosave rather than a Save button.** Edits are merged into a pending patch and sent about 800 ms after typing stops. Requests are serialized so they can't arrive out of order. A failed save puts its changes back in the queue and shows a Retry option. Pending changes are flushed when you leave the editor, and the browser warns before closing a tab with unsaved changes.
- **Optimistic concurrency, with no real-time collaboration.** Every document has a `version` that starts at 1. The client sends `baseVersion` with each save. The server applies the save only if the version still matches, using a single `UPDATE … WHERE id = ? AND version = ?`, so the check and the write can't be split by a second request. A successful save adds 1 to the version. A stale save gets **409** along with the current document. The editor then pauses autosave and shows a banner: "Someone else changed this document. [Load latest version] (your unsaved changes will be replaced)". Conflicting edits are detected but not merged. Real-time co-editing (Yjs/CRDT plus WebSockets) was the biggest feature I cut, because it is a different architecture. Databases created before the `version` column existed get it added on startup (a `PRAGMA table_info` check, then `ALTER TABLE`).
- **Import creates a new document.** This was the clearest user story ("bring my existing doc in"). Attachments would need blob storage and a viewer, which add work without improving the core loop.
- **Roles (viewer and editor)** were the one stretch item. They cost about 30 minutes and make the sharing feature much more realistic.
- **Validation:** title length and emptiness, content size (2 MB), upload size (5 MB), file type allowlist, and role values.
- **Server-side sanitising with an allow-list.** All HTML is cleaned before it's stored, whether it comes from creating a document, saving one or importing a file. Every write goes through one function, `validateContent()`, which calls `sanitizeDocHtml()` in `server/sanitize.js` (built on `sanitize-html`). Only the tags the TipTap StarterKit editor produces are kept: `p br hr h1 h2 h3 strong b em i u s code pre blockquote ul ol li`. The only attribute kept is `start` on `<ol>`, and no URL schemes are allowed (links are disabled in the editor). `<script>` and `<style>` are dropped along with their contents. Other tags are dropped but their text is kept. This replaced an earlier regex filter that could be bypassed. The editor's schema filters again when content loads, as a second layer.
- **Hardening:** a strict Content Security Policy and other security headers (helmet; everything loads from the app's own origin, inline styles are allowed for the editor, framing is blocked). Rate limits allow 20 sign-ins and 30 imports per minute per client. Behind Render and Cloudflare, `req.ip` rotates between proxy IPs, so the limiter keys on Cloudflare's `cf-connecting-ip` header when it's present and falls back to `req.ip`. Sessions expire after 7 days. API responses use camelCase and expose no internal ids. Unicode file names are decoded correctly. A corrupted .docx returns 400 and an oversized upload returns 413. Only the owner can see who a document is shared with.

## What I'd do next (another 2–4 hours)

1. Real-time collaboration with Yjs over WebSockets, replacing detect-and-reload.
2. Version history using snapshots taken on save.
3. Export to PDF and Markdown.
4. Postgres (or a persistent disk) for durable hosted storage.
5. Playwright end-to-end tests for the 8 core user journeys.
