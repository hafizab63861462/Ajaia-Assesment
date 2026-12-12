# QA and security audit report: Ajaia Docs

**Date:** 2026-12-12
**Scope:** commit `7410a98` (`main`). Local isolated instances plus limited, non-destructive checks of https://ajaia-docs-ulll.onrender.com.
**Rules followed:** no app code was changed and nothing was pushed or deployed. Production received only health and header requests, about 7 sign-ins and one temporary document, which was deleted.

> **Status update (later commit):**
> - **A-01 fixed.** The rate limiter now keys on `cf-connecting-ip`.
> - **A-03 partly fixed.** Sessions now expire after 7 days, but there are still no passwords.
> - **A-13 fixed.** Malformed JSON now returns "Invalid JSON body".
> - **A-08 reduced.** `/api/users` returns only email and name, excluding the current user.
> - **API responses now omit internal ids** and use camelCase.
>
> The rest of this report describes the app as it was at commit `7410a98`.

**Evidence labels used in this report**
- **[Auto]**: an assertion in a scripted test, executed and checked.
- **[Manual]**: a hands-on probe whose output I read and interpreted.
- **[Code]**: found by reading code, not executed.

## 1. Executive summary

| Area | Verdict |
|---|---|
| **Overall quality** | Good for a timeboxed build. All 8 core E2E journeys pass in a real browser. No functional or security test failed once mistakes in the test scripts were corrected. |
| **Security posture** | Solid for a demo. Access control (IDOR/BOLA) holds on every endpoint tested, stored XSS is neutralised on the server and rendered safely, all SQL is parameterised, uploads are never written to disk or served, the CSP is strict, and `npm audit` shows 0 vulnerabilities. The main weakness is that **rate limiting is keyed on the wrong IP** behind Render's proxy chain. |
| **Production readiness** | **Ready as a reviewer demo, not as a production product.** Auth is mocked by design, storage is ephemeral, and two UX data-loss edges remain. |

**No Critical or High findings.** There are 2 Medium, 9 Low and 7 Informational findings (section 2).

## 2. Findings

| ID | Severity | Category | Finding | Evidence |
|---|---|---|---|---|
| A-01 | **Medium** | Security / config | Rate limiter keys on the wrong client IP | Manual, on prod and locally |
| A-02 | **Medium** | Data integrity / UX | After a 409 conflict the editor stays editable, and keystrokes are silently discarded | Auto, in browser |
| A-03 | Low | Authentication | Mocked auth: no passwords, sessions never expire, token kept in `localStorage` | Code and Auto. Known, documented as F10 |
| A-04 | Low | Concurrency | `PATCH` without `baseVersion` overwrites blindly | Auto |
| A-05 | Low | Concurrency | A no-op `PATCH` (empty or non-JSON body) still bumps `version` and `updated_at`, causing false conflicts for others | Auto |
| A-06 | Low | UX / error handling | When access is revoked or the document deleted while it's open, the UI shows "Not saved: Document not found" with a Retry that can't succeed, and the text is lost | Auto, in browser |
| A-07 | Low | UX / data loss | If the session is invalidated mid-edit, the app goes to the sign-in page and unsaved text is lost | Auto, in browser |
| A-08 | Low | Data exposure | `/api/users` returns every account's email to any signed-in user, and sharing reveals whether an email exists | Auto |
| A-09 | Low | File upload / DoS | `.docx` conversion has no limit on decompressed size or time (zip-bomb risk) | Code only, not executed |
| A-10 | Low | Accessibility | Share dialog has no focus trap and no `aria-modal`, and the editor area has no accessible name | Auto, in browser |
| A-11 | Low | Robustness | The "New document" guard uses React state, so two clicks fired in one JS task create two documents. A real double-click is fine | Auto, in browser |
| A-12 | Info | File upload | File names containing `/` or `\` keep only the part after the last slash (`a/b.md` becomes title `b`), and `.md` or `notes.md ` (trailing space) are rejected | Auto |
| A-13 | Info | Error handling | Malformed JSON returns the parser's message ("Unexpected end of JSON input"), and a JSON array body is accepted as "use defaults" | Auto |
| A-14 | Info | API | Removing a share that doesn't exist returns 200 (idempotent, acceptable) | Auto |
| A-15 | Info | Performance | No pagination on document lists (known, documented) | Auto |
| A-16 | Info | Performance | The minified JS bundle is 640 KB (Vite warns above 500 KB). It could be split so the editor loads on demand | Manual |
| A-17 | Info | Config | The rate-limit store is in memory per instance, so counts reset on restart and aren't shared across instances | Code |
| A-18 | Info | Docs | The README says a cold start takes about 50 s. One measured cold start took 12.8 s (Render varies) | Manual |

**Retracted during the audit:** an early HEAD request to production returned `X-Powered-By` and no CSP. It was answered by the previous instance mid-rollout. Every later GET returned the full helmet headers.

### Details, reproduction steps and fixes

**A-01 Rate limiter keys on the wrong client IP (Medium)**
- *Affected:* `server/app.js` (`app.set('trust proxy', 1)` and the express-rate-limit key). Production runs behind Cloudflare and then Render, which is more than one proxy hop.
- *Steps:*
  1. On production, send 5 sign-ins from one machine and read the `RateLimit` header. The remaining count went 19, 19, 18, 18, 17, so at least two separate buckets served one client.
  2. A spoofed `X-Forwarded-For` didn't open a fresh bucket on production.
  3. Locally, after 20 sign-ins return 429, the same request with `X-Forwarded-For: 198.51.100.9` returns **200**.
- *Expected:* one bucket per real client IP, which can't be spoofed.
- *Actual:* the bucket key appears to be an intermediate proxy IP. Unrelated users can share a bucket, so one client could lock others out of sign-in, and the effective limit is a multiple of 20. When the app is reached directly, the limit can be bypassed completely.
- *Fix:* temporarily log `req.ip` and `X-Forwarded-For` on Render to count the hops, then set `trust proxy` to that number or to the proxy IP ranges. Alternatively, key on Render's documented client-IP header. Add a test that a spoofed `X-Forwarded-For` can't reset the bucket.
- *Confidence:* the local bypass is confirmed. The production keying is inferred from the header counts and needs the logging step to confirm.

**A-02 Edits after a conflict are silently lost (Medium)**
- *Affected:* `client/src/Editor.jsx` (`queue()` returns early while `conflictRef` is set).
- *Steps:*
  1. Carol and Alice open the same document. Carol types, which saves.
  2. Alice types, gets a 409, and the banner appears.
  3. Alice keeps typing.
- *Expected:* Alice can't type, or her text is kept somewhere.
- *Actual:* the editor stays editable and the new text appears. It is never saved, and "Load latest version" replaces it.
- *Fix:* call `editor.setEditable(false)` while in conflict, and offer "Copy my version" (or keep the local HTML) before loading the latest.

**A-04 / A-05 Concurrency gaps (Low)**
- *A-04:* a `PATCH` with no `baseVersion` returns 200 and overwrites. *Fix:* require `baseVersion` for content changes.
- *A-05:* a `PATCH` with `content-type: text/plain` returned 200 and moved the version from 4 to 5. *Fix:* return 415 for non-JSON bodies, and skip the update when neither title nor content changed.

**A-06 / A-07 Unsaved work lost on access or session loss (Low)**
- *A-06:* Alice revokes Carol while Carol's editor is open. Carol types and sees "Not saved: Document not found [Retry]". *Fix:* treat 403/404 on save as "You no longer have access", disable the editor, and offer to copy the text.
- *A-07:* the session is ended server-side while editing, and the app returns to sign-in. *Fix:* keep unsaved changes in `localStorage` per document and restore them after sign-in.

**A-08 User enumeration (Low):** acceptable for seeded demo users. *Fix:* search users by prefix with a limit, or use an invite-by-email flow that gives the same response whether or not the account exists.

**A-09 .docx zip bomb (Low, code review only):** mammoth decompresses the whole file in memory. *Fix:* check the total uncompressed size before converting, or convert in a worker with memory and time limits. I didn't execute this, to avoid a resource-exhaustion test.

**A-10 Accessibility (Low):** after 12 Tab presses, focus left the dialog. *Fix:* add `aria-modal="true"`, trap focus and return it to the Share button on close, and give the `.tiptap` element `aria-label="Document content"`.

**A-11 Double creation (Low):** *Fix:* use a `useRef` guard in `create()` and `onImport()`.

## 3. Test coverage

### Executed

| Suite | Assertions | Passed | Failed | Notes |
|---|---|---|---|---|
| Repo unit/integration (`npm test`) | 15 | 15 | 0 | Unchanged by this audit |
| API black-box script [Auto] | 78 | 78 | 0 | Initially 2 failures. Both were my test errors: a 2.04 MB payload was under the 2 MiB limit, and `<br>`→`<br />` is harmless reformatting. Retested and passing |
| Browser E2E, 3 Chrome instances over DevTools [Auto] | 46 | 46 | 0 | Initially 4 failures. All were test-timing or input problems (assertions made before the list loaded, a raw keydown without Enter, same-task clicks). Retested with realistic input and passing. The same-task click finding is A-11 |
| Rate limiting [Manual] | 4 probes | 4 | 0 | 21st sign-in and 31st import get 429, other routes are unaffected, and the spoof bypass is A-01 |
| Production read-only [Manual] | 6 probes | 6 | 0 | Health, headers, CORS, unauthenticated 401, 409 and sanitising live, rate-limit headers |
| Static checks [Manual] | 4 | 4 | 0 | `npm audit` (server and client) 0 vulnerabilities, no secrets in git history or bundle, no tracked `.env`/`.db`, no SQL built from strings |

**The 8 priority E2E journeys, all passing in the browser [Auto]:**
1. **Sign in and create a document.**
2. **Edit, format, save and reopen.** Covers h1, bold, bulleted and numbered lists, ⌘I and ⌘U, and undo/redo. The server copy matches.
3. **Import a file.** A Unicode-named .md file imported with formatting kept and its XSS payload stripped. An unsupported file showed an error in the UI.
4. **Owner shares by email.** This includes the unknown-email and share-with-owner errors.
5. **Recipient opens the shared document.** It appears under "Shared with me" with a View only badge, and the editor is read-only.
6. **Unauthorized user is rejected.** They see "does not exist or no access", and the document isn't in their list.
7. **Owner revokes access.** The editor's write is rejected and the viewer loses access on the next navigation, with no reload needed.
8. **Data persists.** Covers refresh, back and forward, and sign-out then sign-in.

**Also verified [Auto]:**
- **Conflicts:** the conflict banner appears, "Load latest version" works, and autosave resumes afterwards.
- **Network:** going offline shows "Not saved" with Retry, and Retry saves after reconnecting. With 1.5 s latency, overlapping saves still don't conflict with each other.
- **Leaving the editor:** the `beforeunload` prompt fires, and edits made just before leaving are saved. In-app navigation saves pending edits first.
- **XSS:** a stored-XSS title is rendered as text. Reflected and hash-based XSS produce no dialog.
- **Layout:** no horizontal overflow at 375, 768 or 1440 px.
- **Keyboard:** sign-in works with the keyboard alone, and Escape closes the share dialog.
- **Console:** no console errors or CSP violations, apart from expected 4xx network lines.

### Not performed

- **OWASP ZAP or Burp scans.** No tools were installed.
- **Browsers other than Chrome**, and real mobile devices. Mobile layout was emulated only.
- **Server restart during a save, and memory-leak profiling.**
- **Database connection failure.** SQLite is embedded, so it doesn't apply.
- **Load or denial-of-service tests, and the .docx zip bomb.** Ruled out by the rules.
- **Destructive tests on production**, and production tests beyond the probes listed above.
- **Real authentication and session-expiry tests.** Auth is mocked by design.

### Automated tests added

None were added to the repo, because the brief says not to change code before approval. The audit scripts are reusable from the scratchpad:
- `/private/tmp/claude-501/s/761426182389/scratchpad/api-audit.mjs`
- `/private/tmp/claude-501/s/761426182389/scratchpad/e2e-audit.mjs`

The scratchpad may be cleared, so these should be moved into the repo if you want to keep them.

## 4. Security report

- **Authentication:** missing, invalid, tampered and logged-out tokens all get 401, and every data endpoint requires auth [Auto]. Auth is mocked: there are no passwords to hash, no expiry, and the token lives in `localStorage` (A-03). Brute force isn't applicable without passwords. The sign-in rate limit exists but is keyed wrongly (A-01).
- **Authorization / IDOR / BOLA:** a stranger gets 404 for GET, PATCH, DELETE, listing shares and sharing to themselves. Viewers can't write. Editors can't delete, re-share, raise their own role or remove others. Mass assignment of `owner_id`, `version` and `id` is ignored. Revoking takes effect immediately. All of this is enforced on the server, not just hidden in the UI [Auto].
- **XSS:** 12 payload variants were neutralised on save, Markdown import was sanitised, and titles are rendered by React as text. No dialogs appeared from hash or query payloads. The CSP blocks inline scripts as a second layer [Auto].
- **Injection:** every query is a parameterised prepared statement [Code]. SQL-injection strings in IDs and the sign-in field got 404 or 401, and the table was intact afterwards [Auto].
- **File upload:** the extension allowlist is enforced, so .html, .svg, .exe and extensionless files get 415. Double extensions are parsed as the final type and sanitised. MIME type is ignored, which is safe because content is only parsed as text. Traversal names are reduced to a base name. Files are held in memory only, never written to disk or served. The 5 MB limit returns 413, and corrupt or empty .docx files return 400 [Auto]. The zip-bomb gap is A-09.
- **Configuration:**
  - CSP, `nosniff`, `frame-ancestors 'none'` and HSTS are present, and `X-Powered-By` is removed (local and production) [Auto/Manual].
  - CORS isn't enabled. CSRF doesn't apply, because auth uses a bearer header rather than cookies.
  - Error responses for 500s are generic.
  - There's no SSRF surface, because the server never fetches URLs.
- **Dependencies:** `npm audit` reports 0 vulnerabilities in both server and client. No secrets were found.

## 5. Performance report (local, Apple Silicon, Node 24)

| Measurement | Result |
|---|---|
| `GET /api/documents` × 50 | p50 1.0 ms, p95 1.6 ms |
| 40 parallel document creates | 49 ms total |
| 30 sequential versioned saves | p50 1.8 ms |
| Saving 1.8 MB of content | 65 ms |
| Opening a 550 KB document (6,000 paragraphs) in the browser | 405 ms to render, 77 ms per keystroke, autosave OK |
| Production warm health check | 0.35–0.98 s, mostly network distance. Cold start measured at 12.8 s |

- **Bottlenecks:** none at demo scale. The likely limits at scale are every autosave sending the whole document (up to 2 MB per save), an unpaginated list, and a 640 KB bundle.
- **Concurrency:** truly parallel saves on the same version give exactly one 200 and one 409, so the atomic check works.
- **Recommendations:** pagination, splitting the bundle (lazy-load TipTap), and later sending only changes (deltas or CRDT updates).

## 6. Prioritised action plan

1. **Critical before deployment:** none.
2. **High priority:**
   - **A-01:** fix the `trust proxy` hop count and the rate-limit key, and add a spoofing regression test.
   - **A-02:** make the editor read-only during a conflict, and keep the user's text available to copy.
3. **Medium priority:**
   - **A-06 and A-07:** keep unsaved drafts in `localStorage` and show clear "access lost" or "signed out" states.
   - **A-04 and A-05:** require `baseVersion`, skip no-op saves, and return 415 for non-JSON bodies.
   - **A-09:** cap the decompressed size of .docx files.
4. **Optional enhancements:**
   - **A-10:** accessibility fixes for the dialog and editor.
   - **A-11:** a ref guard against double creation.
   - **A-08:** a user search or invite flow.
   - **A-16:** split the bundle.
   - **A-13:** a generic JSON error message.
   - **A-15:** pagination.
   - **Playwright:** move the 8 journeys into a committed Playwright suite in CI.
   - **Semgrep:** add a lightweight static scan in CI.
   - **A-03:** real auth with session expiry, ideally in HttpOnly cookies with CSRF protection.

## 7. Security tools: are they worth it here?

| Tool | Verdict |
|---|---|
| **npm audit** | Used: 0 vulnerabilities. Keep it in CI. |
| **Playwright** | Recommended. It would turn the browser journeys above into maintainable tests. It adds one dev dependency and a browser download. |
| **Semgrep** | Useful and cheap. The free Node/Express rules would catch regressions such as SQL built from strings or a disabled CSP. |
| **OWASP ZAP** | Optional. A baseline scan against a local instance would mostly re-confirm the headers, XSS and auth results already covered. |
| **Burp Suite** | Low added value. The manual API probing it's used for was done with scripts. |
| **Snyk** | Mostly overlaps with npm audit at this size. Optional. |

No tools or dependencies were installed during this audit.
