# AI workflow note

## Tools used

- **Claude Code** (an agent in the terminal and VS Code) for reading the brief, scaffolding, writing most of the first-pass code, running builds and tests, and applying fixes from testing and audits.

## Where AI materially sped things up

- It turned the brief into a scoped plan with deliberate cuts: no real-time collaboration, import rather than attachments, mocked auth.
- It produced the boilerplate quickly: the Express routes, the SQLite schema, the TipTap toolbar wiring, and the CSS.
- It wrote the API integration tests, including the sharing role matrix, and a regression test for each audit fix.
- It drafted the documentation.

## What was changed or rejected

- **The AI's first HTML filter was regex-based and could be bypassed** (for example with unquoted `onerror=alert(1)`). I replaced it with a `sanitize-html` allow-list limited to the tags the editor actually produces.
- **The first test script (`node --test test/`) found no tests on Node 24.** I changed it to use an explicit glob.
- **The first version saved with "last write wins".** I rejected that once concurrent edits were shown to silently overwrite each other, and replaced it with a version check and a 409.

## How correctness, UX and reliability were verified

AI output was treated as a draft until it was checked against the running system.

**(a) The live deployment caught what local tests missed.** The first Render deploy crashed on every API call with "statement has been finalized". `node:sqlite` finalizes prepared statements when the database object is garbage-collected. Nothing kept a reference to it after startup, and the Node version on Render made this show up. Local tests passed throughout. The crash was found only by testing the live URL. The fix keeps the database referenced for the app's lifetime and requires Node 22.13 or later.

**(b) A QA and security audit of the live app** found four main problems: concurrent edits silently overwrote each other, the API stored unsanitised HTML, Unicode file names were garbled, and a corrupt .docx returned 500. Each was fixed together with a regression test. A Unicode test was confirmed to fail without its fix. See [AUDIT_SUMMARY.md](../AUDIT_SUMMARY.md) for all findings.

**(c) Access control was verified live:**
- Users with no access get 404 for a document, so its existence isn't revealed.
- Viewers can't edit, and editors can't delete or re-share.
- Removing someone's access takes effect immediately.

**Automated checks:**
- `npm test` runs 15 API integration tests.
- After adding the CSP, the production build was driven in headless Chrome. The editor rendered, edits autosaved, the share dialog opened, and Chrome reported no console or CSP errors.
