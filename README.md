# Ajaia Docs: a lightweight collaborative document editor

A small Google Docs-style slice: create and edit rich-text documents, import files, and share documents with other users (viewer or editor access). Everything persists in SQLite.

**Live demo:** https://ajaia-docs-ulll.onrender.com (the free tier sleeps when idle, so the first request can take about 50 seconds)
**Walkthrough video:** see [VIDEO_URL.txt](VIDEO_URL.txt)

## Demo accounts (email-only sign-in, no password)

| User | Email | Suggested use |
|---|---|---|
| Alice Owner | `alice@example.com` | Create documents and share them |
| Bob Reviewer | `bob@example.com` | Receive a **view-only** share |
| Carol Editor | `carol@example.com` | Receive an **edit** share |

To see sharing from both sides, use two browsers or a private window, one for each user.

## Features

- **Documents:** create, rename (click the title), edit, delete (owner only). Changes autosave about 0.8 s after you stop typing and show a status (Editing…, Saving…, All changes saved, or Not saved with a Retry button).
- **Rich text (TipTap/ProseMirror):** bold, italic, underline, strikethrough, headings H1–H3, bulleted and numbered lists, blockquote, undo/redo, clear formatting. Keyboard shortcuts work (⌘B, ⌘I, ⌘U and so on).
- **File import:** `.txt`, `.md` and `.docx` files (max 5 MB) are each converted into a **new** document. Markdown and Word headings, lists and bold or italic text are kept. Other file types are rejected with a clear message. The UI states the same limits.
- **Sharing:** the owner shares by email with **Can edit** or **Can view** access, can change roles and can remove access. The home page separates **My documents** from **Shared with me** (with the owner's name and an access badge). Viewers get a read-only editor with no toolbar.
- **Access control is enforced on the server.** Documents you can't access return 404, so their existence isn't revealed. Editors can't delete or re-share. Only the owner can see who a document is shared with.
- **Concurrent edits are detected.** A save based on an out-of-date version gets a 409, and the editor offers to load the latest version.
- **Hardening:** every stored HTML document passes an allow-list sanitiser, the server sends security headers including a strict CSP, and sign-in and import are rate-limited.

## Run locally

Requires **Node.js 22.13 or later** (it uses the built-in `node:sqlite` module, so there's no native build step).

```bash
npm install          # server dependencies
npm run build        # installs and builds the React client into client/dist
npm start            # http://localhost:3001 (serves the API and the built client)
```

Development with hot reload (two terminals):

```bash
npm run dev          # API on :3001 (restarts on change)
npm run dev:client   # Vite on :5173, proxies /api to :3001
```

Data is stored in `data/app.db`. Set `DB_PATH` to change the location and `PORT` to change the port. The seeded users are created automatically on first start.

Sample files for trying the import are in [samples/](samples/).

## Tests

```bash
npm test
```

There are 19 API integration tests (`node:test` with an in-memory SQLite database). They cover authentication, the create/rename/edit/reopen round-trip with formatting preserved, validation, the sharing role matrix including revoking access, stale-save conflicts (409), XSS sanitising, import edge cases (Unicode file names, corrupt .docx, oversized files), security headers, per-client rate limiting, response shapes and session expiry.

## Deployment

The app is a single Node process with no paid services. It's deployed on Render's free plan from `render.yaml` (build: `npm install && npm run build`, start: `npm start`, Node 22.x). Any host that runs Node 22.13 or later works the same way.

## Known limitations

- **Data is temporary on the live demo.** Render's free-tier disk is ephemeral, so data resets on restart, on redeploy, or after about 15 minutes idle. The first request after idling takes about 50 seconds. For durable storage, attach a persistent disk and point `DB_PATH` at it, or move to Postgres.
- **Auth is mocked.** There are no passwords. Sessions expire after 7 days.
- **Concurrent edits are detected but not merged.** A conflicting save gets a 409 and a "Load latest version" option. There is no real-time co-editing.
- **No pagination** on document lists.

## Project layout

```
server/
  index.js        entry point: opens the DB and serves the API and the client build
  app.js          Express app: auth, documents, sharing, import, error handling
  db.js           SQLite schema and seeded users
  importers.js    .txt/.md/.docx → HTML
  sanitize.js     allow-list HTML sanitiser used on every content write
client/src/
  App.jsx         auth gate and hash router
  DocList.jsx     owned and shared lists, new document, import
  Editor.jsx      TipTap editor, toolbar, debounced autosave
  ShareDialog.jsx share by email, change role, remove access
test/api.test.js
docs/ARCHITECTURE.md, docs/AI_WORKFLOW.md
SUBMISSION.md, AUDIT_SUMMARY.md, VIDEO_URL.txt
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for design decisions and tradeoffs.
