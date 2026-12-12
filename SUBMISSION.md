# Submission contents

| Item | Location |
|---|---|
| Source code | `server/`, `client/`, `test/` |
| Setup and run instructions | [README.md](README.md) |
| Architecture note | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| AI workflow note | [docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md) |
| Walkthrough video URL | [VIDEO_URL.txt](VIDEO_URL.txt) |
| Live product URL | _<add URL>_ |
| Test accounts | `alice@example.com`, `bob@example.com`, `carol@example.com` (click to sign in, no password) |
| Sample import files | [samples/](samples/) |
| Automated tests | `npm test` (test/api.test.js) |

## Status

**Works end to end:** creating, renaming, editing and deleting documents; rich-text formatting; autosave; persistence across refresh; importing .txt, .md and .docx files as new documents; sharing by email with viewer or editor roles; changing and removing access; separate lists for owned and shared documents; access control enforced on the server.

**Deliberately not built:** real-time collaboration and presence, comments, version history, export, real authentication, and file attachments.

**Next 2–4 hours:** stale-write detection, Markdown/PDF export, Playwright end-to-end tests, and durable hosted storage. See the architecture note.
