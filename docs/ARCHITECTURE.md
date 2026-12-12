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
documents(id, owner_id, title, content, created_at, updated_at)
shares(document_id, user_id, role)           -- role ∈ {viewer, editor}, PK(document_id, user_id)
```

- **Content is stored as HTML** produced by TipTap's `getHTML()`. HTML round-trips cleanly through the editor and is also what the importers produce, so there is one format everywhere. TipTap's JSON would have been the alternative, but HTML is easier to inspect and export.
- Every access check goes through one function, `loadDoc(req, need)`. It resolves the caller's access as `owner`, `editor`, `viewer` or none, and compares it against what the action requires. Documents the caller cannot access return **404**, not 403, so a document ID doesn't reveal that the document exists.

## Key decisions and tradeoffs

- **Mocked auth.** Users sign in by choosing a seeded account. The server still issues real session tokens and every route checks them, so the access logic is the same as it would be with real authentication. Only the identity check is mocked.
- **Autosave rather than a Save button.** Edits are merged into a pending patch and sent about 800 ms after typing stops. Requests are serialized so they can't arrive out of order. A failed save puts its changes back in the queue and shows a Retry option. Pending changes are flushed when you leave the editor, and the browser warns before closing a tab with unsaved changes.
- **Last write wins, with no real-time collaboration.** Two editors working on the same document at the same time can overwrite each other's changes. Real-time editing (Yjs/CRDT plus websockets) was the biggest feature I cut. It is a different architecture and would not fit the timebox with the quality I wanted.
- **Import creates a new document.** This was the clearest user story ("bring my existing doc in"). Attachments would need blob storage and a viewer, which add work without improving the core loop.
- **Roles (viewer and editor)** were the one stretch item. They cost about 30 minutes and make the sharing feature much more realistic.
- **Validation:** title length and emptiness, content size (2 MB), upload size (5 MB), file type allowlist, and role values. All stored HTML (create, save and import) passes an allow-list sanitiser (`sanitize-html`, in `server/sanitize.js`). It keeps only the tags the editor produces, no attributes except `start` on `<ol>`, and no URLs. The editor's schema filters again when content loads.
- **Hardening:** a strict Content Security Policy and other security headers (helmet; everything loads from the app's own origin, inline styles are allowed for the editor, framing is blocked). Rate limits allow 20 sign-ins and 30 imports per minute per IP, with `trust proxy` set for Render. Unicode file names are decoded correctly. A corrupted .docx returns 400 and an oversized upload returns 413. Only the owner can see who a document is shared with.

## What I'd do next (another 2–4 hours)

1. Detect conflicts: send `updatedAt` with each save and reject stale writes with a "reload" prompt. After that, consider Yjs for real-time editing.
2. Export documents to Markdown or PDF.
3. Real authentication (magic link or OAuth) and inviting users who don't have an account yet.
4. A persistent volume or Postgres for durable hosted storage. Version history using snapshots taken on save.
5. Frontend tests (Playwright) for the editor and share flows. Split the bundle so the editor code loads only when needed.
