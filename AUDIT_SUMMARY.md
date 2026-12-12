# QA and security audit summary

These findings come from an audit of the deployed app. Each fix has a regression test in [test/api.test.js](test/api.test.js) wherever an API test could cover it.

| ID | Finding | Status |
|---|---|---|
| F1 | Concurrent edits silently overwrote each other (both saves returned 200) | **Fixed.** Version check; stale saves get 409 and the editor offers "Load latest version" |
| F2 | API stored raw HTML: `<script>`, `onerror=` handlers and `javascript:` URLs were saved, and the regex filter could be bypassed | **Fixed.** Allow-list sanitiser (`sanitize-html`) on every content write |
| F3 | Unicode file names were garbled on import (decoded as latin1) | **Fixed.** Multer decodes file names as UTF-8 |
| F4 | A corrupt .docx returned 500 | **Fixed.** Returns 400 "Could not read this .docx file." |
| F5 | An oversized upload returned 400 | **Fixed.** Returns 413 |
| F6 | No rate limiting on sign-in or import. After the first fix, limits still didn't work live: behind Render and Cloudflare, `req.ip` rotated between proxy IPs | **Fixed.** 20 sign-ins and 30 imports per minute per client. The key is the `cf-connecting-ip` header, falling back to `req.ip` |
| F7 | Missing security headers; `X-Powered-By` was exposed | **Fixed.** Helmet with a strict CSP and `frame-ancestors 'none'`; `X-Powered-By` disabled |
| F8 | Editors and viewers could list who a document was shared with | **Fixed.** Share list is owner-only (403 for editors and viewers) |
| F9 | Data on the live demo is temporary (Render free-tier ephemeral disk) | **Documented** in the README's known limitations |
| F10 | Auth is mocked: no passwords | **Documented** in the README's known limitations. Session expiry is now fixed separately (F12) |
| F11 | API responses exposed internal fields (`owner_id`, user ids, snake_case keys) | **Fixed.** API responses are minimised: no internal ids, consistent camelCase. The share list keeps `userId`, which revoking needs |
| F12 | Sessions never expired | **Fixed.** 7-day session expiry: expired tokens get 401 and are deleted on the next sign-in |
