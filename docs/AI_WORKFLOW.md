# AI workflow note

> **Candidate: edit this file so it reflects your actual experience.** Below is a factual starting point describing how the initial build was produced.

## Tools used

- **Claude Code** (an agent in the terminal and VS Code) for reading the brief, scaffolding, writing most of the first-pass code, and running builds and tests.

## Where AI materially sped things up

- It turned the brief into a scoped plan with deliberate cuts: no real-time collaboration, import rather than attachments, mocked auth.
- It produced the boilerplate quickly: the Express routes, the SQLite schema, the TipTap toolbar wiring, and the CSS.
- It wrote the API integration test suite, including the sharing role matrix.
- It drafted the documentation (README, architecture note).

## What was changed or rejected

- The first test script (`node --test test/`) found no tests on Node 24. I changed it to use an explicit glob.
- _Add your own: anything you rewrote, simplified or rejected (for example a library suggestion, a UI choice, or the save logic)._

## How correctness, UX and reliability were verified

- **Automated:** `npm test` covers authentication, the content round-trip, validation, every sharing role, revoking access, and import including sanitisation and unsupported types.
- **Smoke test:** the production build was served by the Node server, and login, document creation and the app-shell fallback for unknown URLs were checked over HTTP.
- **Manual:** _Add your own: walk through the flows in two browsers (Alice shares with Bob as viewer and with Carol as editor; check badges, the read-only view and that edits persist after refresh; import the files in `samples/`)._
