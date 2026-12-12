# Submission

**Live app:** https://ajaia-docs-ulll.onrender.com (free tier: the first request after idling takes about 50 seconds, and data resets on restart, redeploy or after about 15 minutes idle)

**Test accounts** (email-only sign-in, no password; click a name on the sign-in page):

| Email | Suggested use |
|---|---|
| `alice@example.com` | Owner: create documents and share them |
| `bob@example.com` | Receives a view-only share |
| `carol@example.com` | Receives an edit share |

To test sharing from both sides, use two browsers or a private window.

## What's included

| Item | Location |
|---|---|
| Source code | `server/`, `client/`, `test/` |
| Setup, run instructions and known limitations | [README.md](README.md) |
| Architecture note | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| AI workflow note | [docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md) |
| QA and security audit findings | [AUDIT_SUMMARY.md](AUDIT_SUMMARY.md) |
| Walkthrough video URL | [VIDEO_URL.txt](VIDEO_URL.txt) |
| Automated tests (19) | [test/api.test.js](test/api.test.js), run with `npm test` |
| Sample import files | [samples/](samples/) |
| Deployment config | [render.yaml](render.yaml) |

## What works

- Create, rename, edit and delete documents. Changes autosave and the editor shows the save status.
- Rich text: bold, italic, underline, strikethrough, H1–H3, bulleted and numbered lists, quotes, undo and redo.
- Import .txt, .md and .docx files (up to 5 MB) as new documents.
- Share by email with view or edit access. Owners can change roles and remove access, and removing access takes effect immediately. The home page separates My documents from Shared with me.
- Server-enforced access control, persistence in SQLite, detection of concurrent edits (409 plus "Load latest version"), allow-list HTML sanitising, security headers and rate limiting.

## What's incomplete

- No real-time co-editing. Conflicting edits are detected but not merged.
- Auth is mocked: there are no passwords (sessions do expire after 7 days).
- Data on the live demo is temporary (Render free tier).
- No pagination, comments, version history or export.
- No browser-level (end-to-end) automated tests. The tests cover the API.

## Next 2–4 hours

1. Real-time collaboration with Yjs over WebSockets.
2. Version history.
3. Export to PDF and Markdown.
4. Postgres for durable hosting.
5. Playwright end-to-end tests for the 8 core user journeys.
