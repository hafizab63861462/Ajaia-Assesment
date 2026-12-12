# QA and security audit summary

These findings come from an audit of the deployed app. Each fix has a regression test in [test/api.test.js](test/api.test.js) wherever an API test could cover it.

| ID | Finding | Status |
|---|---|---|
| F1 | Concurrent edits silently overwrote each other (both saves returned 200) | **Fixed.** Version check; stale saves get 409 and the editor offers "Load latest version" |
| F2 | API stored raw HTML: `<script>`, `onerror=` handlers and `javascript:` URLs were saved, and the regex filter could be bypassed | **Fixed.** Allow-list sanitiser (`sanitize-html`) on every content write |
| F3 | Unicode file names were garbled on import (decoded as latin1) | **Fixed.** Multer decodes file names as UTF-8 |
| F4 | A corrupt .docx returned 500 | **Fixed.** Returns 400 "Could not read this .docx file." |
| F5 | An oversized upload returned 400 | **Fixed.** Returns 413 |
| F6 | No rate limiting on sign-in or import | **Fixed.** 20 sign-ins and 30 imports per minute per IP, with `trust proxy` set for Render |
| F7 | Missing security headers; `X-Powered-By` was exposed | **Fixed.** Helmet with a strict CSP and `frame-ancestors 'none'`; `X-Powered-By` disabled |
| F8 | Editors and viewers could list who a document was shared with | **Fixed.** Share list is owner-only (403 for editors and viewers) |
| F9 | Data on the live demo is temporary (Render free-tier ephemeral disk) | **Documented** in the README's known limitations |
| F10 | Auth is mocked: no passwords, sessions don't expire | **Documented** in the README's known limitations |
