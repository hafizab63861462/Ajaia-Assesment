import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';

let server;
let base;
let db;

before(async () => {
  db = openDb(':memory:');
  const app = createApp(db);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

async function api(path, { token, method = 'GET', body, form } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, {
    method,
    headers,
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

const login = async (email) => (await api('/login', { method: 'POST', body: { email } })).data.token;

test('rejects unauthenticated access and unknown users', async () => {
  assert.equal((await api('/documents')).status, 401);
  assert.equal((await api('/login', { method: 'POST', body: { email: 'nobody@x.com' } })).status, 401);
});

test('create, rename, edit and reopen a document with formatting preserved', async () => {
  const alice = await login('alice@example.com');
  const created = await api('/documents', { token: alice, method: 'POST', body: { title: 'Plan' } });
  assert.equal(created.status, 201);
  const id = created.data.document.id;

  const html = '<h1>Q1</h1><p><strong>bold</strong> <em>it</em> <u>u</u></p><ul><li><p>one</p></li></ul>';
  const patched = await api(`/documents/${id}`, {
    token: alice,
    method: 'PATCH',
    body: { title: 'Q1 Plan', content: html },
  });
  assert.equal(patched.status, 200);

  const reopened = await api(`/documents/${id}`, { token: alice });
  assert.equal(reopened.data.document.title, 'Q1 Plan');
  assert.equal(reopened.data.document.content, html);
  assert.equal(reopened.data.document.access, 'owner');
});

test('validates input', async () => {
  const alice = await login('alice@example.com');
  const res = await api('/documents', { token: alice, method: 'POST', body: { title: '   ' } });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /empty/);
});

test('sharing: owner grants access, roles are enforced, lists distinguish owned vs shared', async () => {
  const alice = await login('alice@example.com');
  const bob = await login('bob@example.com');
  const carol = await login('carol@example.com');
  const { id } = (await api('/documents', { token: alice, method: 'POST', body: { title: 'Secret' } })).data.document;

  // Not shared yet: invisible to Bob (404, not 403, so existence isn't leaked).
  assert.equal((await api(`/documents/${id}`, { token: bob })).status, 404);

  // Only the owner can share.
  assert.equal(
    (await api(`/documents/${id}/shares`, { token: bob, method: 'POST', body: { email: 'bob@example.com' } })).status,
    404
  );

  await api(`/documents/${id}/shares`, { token: alice, method: 'POST', body: { email: 'bob@example.com', role: 'viewer' } });
  await api(`/documents/${id}/shares`, { token: alice, method: 'POST', body: { email: 'carol@example.com', role: 'editor' } });

  // Viewer can read but not write.
  assert.equal((await api(`/documents/${id}`, { token: bob })).data.document.access, 'viewer');
  assert.equal((await api(`/documents/${id}`, { token: bob, method: 'PATCH', body: { content: '<p>x</p>' } })).status, 403);

  // Editor can write, but cannot delete or re-share.
  assert.equal((await api(`/documents/${id}`, { token: carol, method: 'PATCH', body: { content: '<p>hi</p>' } })).status, 200);
  assert.equal((await api(`/documents/${id}`, { token: carol, method: 'DELETE' })).status, 403);

  const bobList = (await api('/documents', { token: bob })).data;
  assert.ok(bobList.shared.some((d) => d.id === id && d.ownerName === 'Alice Owner' && d.access === 'viewer'));
  assert.ok(!bobList.owned.some((d) => d.id === id));

  // Revoke, using the userId from the owner-only share list.
  const bobShare = (await api(`/documents/${id}/shares`, { token: alice })).data.shares.find(
    (s) => s.email === 'bob@example.com'
  );
  await api(`/documents/${id}/shares/${bobShare.userId}`, { token: alice, method: 'DELETE' });
  assert.equal((await api(`/documents/${id}`, { token: bob })).status, 404);
});

test('imports .md and .txt files as new documents and rejects unsupported types', async () => {
  const alice = await login('alice@example.com');
  const upload = (name, content) => {
    const form = new FormData();
    form.append('file', new Blob([content]), name);
    return api('/import', { token: alice, method: 'POST', form });
  };

  const md = await upload('notes.md', '# Title\n\n- **one**\n- two\n\n<script>alert(1)</script>');
  assert.equal(md.status, 201);
  assert.equal(md.data.document.title, 'notes');
  assert.match(md.data.document.content, /<h1>Title<\/h1>/);
  assert.match(md.data.document.content, /<strong>one<\/strong>/);
  assert.doesNotMatch(md.data.document.content, /<script/);

  const txt = await upload('hello.txt', 'line <1>\n\npara 2');
  assert.equal(txt.data.document.content, '<p>line &lt;1&gt;</p><p>para 2</p>');

  const bad = await upload('image.png', 'xx');
  assert.equal(bad.status, 415);
});

test('optimistic concurrency: a stale save gets 409 with the current document', async () => {
  const alice = await login('alice@example.com');
  const carol = await login('carol@example.com');
  const created = (await api('/documents', { token: alice, method: 'POST', body: { title: 'Race' } })).data.document;
  assert.equal(created.version, 1);
  await api(`/documents/${created.id}/shares`, {
    token: alice,
    method: 'POST',
    body: { email: 'carol@example.com', role: 'editor' },
  });

  // Both users start from version 1.
  const first = await api(`/documents/${created.id}`, {
    token: alice,
    method: 'PATCH',
    body: { content: '<p>Alice wins</p>', baseVersion: 1 },
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.document.version, 2);

  const second = await api(`/documents/${created.id}`, {
    token: carol,
    method: 'PATCH',
    body: { content: '<p>Carol overwrites</p>', baseVersion: 1 },
  });
  assert.equal(second.status, 409);
  assert.equal(second.data.error, 'This document was changed by someone else.');
  assert.equal(second.data.document.content, '<p>Alice wins</p>');
  assert.equal(second.data.document.version, 2);

  // The stale write was not applied.
  const current = (await api(`/documents/${created.id}`, { token: alice })).data.document;
  assert.equal(current.content, '<p>Alice wins</p>');
});

const XSS_PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<a href="javascript:alert(1)">click</a>',
  '<svg onload=alert(1)><circle /></svg>',
];
const SAFE_FORMATTING =
  '<h1>Title</h1><p><strong>bold</strong> <em>italic</em> <u>under</u></p>' +
  '<ul><li><p>bullet</p></li></ul><ol><li><p>numbered</p></li></ol>';

function assertNoXss(html) {
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /alert\(1\)/);
  assert.doesNotMatch(html, /onerror|onload/i);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /<(img|svg|a)\b/i);
}

test('sanitises dangerous HTML on create and PATCH, preserving editor formatting', async () => {
  const alice = await login('alice@example.com');
  const created = await api('/documents', {
    token: alice,
    method: 'POST',
    body: { title: 'XSS create', content: XSS_PAYLOADS.join('') + SAFE_FORMATTING },
  });
  assert.equal(created.status, 201);
  assertNoXss(created.data.document.content);

  const id = created.data.document.id;
  const patched = await api(`/documents/${id}`, {
    token: alice,
    method: 'PATCH',
    body: { content: SAFE_FORMATTING + XSS_PAYLOADS.join('') },
  });
  assert.equal(patched.status, 200);

  const stored = (await api(`/documents/${id}`, { token: alice })).data.document.content;
  assertNoXss(stored);
  // Text of the discarded <a> survives, the rest of the payload is gone, formatting is exact.
  assert.equal(stored, SAFE_FORMATTING + 'click');
});

test('keeps the ol start attribute and drops all other attributes', async () => {
  const alice = await login('alice@example.com');
  const res = await api('/documents', {
    token: alice,
    method: 'POST',
    body: { content: '<ol start="3" class="x"><li><p style="color:red">three</p></li></ol>' },
  });
  assert.equal(res.data.document.content, '<ol start="3"><li><p>three</p></li></ol>');
});

test('sanitises dangerous HTML in imported Markdown', async () => {
  const alice = await login('alice@example.com');
  const form = new FormData();
  form.append('file', new Blob(['# Imported\n\n**bold** text\n\n' + XSS_PAYLOADS.join('\n\n')]), 'evil.md');
  const res = await api('/import', { token: alice, method: 'POST', form });
  assert.equal(res.status, 201);
  assertNoXss(res.data.document.content);
  assert.match(res.data.document.content, /<h1>Imported<\/h1>/);
  assert.match(res.data.document.content, /<strong>bold<\/strong>/);
});

async function importFile(token, name, content) {
  const form = new FormData();
  form.append('file', new Blob([content]), name);
  return api('/import', { token, method: 'POST', form });
}

test('import keeps Unicode filenames intact in the title', async () => {
  const alice = await login('alice@example.com');
  const res = await importFile(alice, 'ملاحظات 📄.md', '# hi');
  assert.equal(res.status, 201);
  assert.equal(res.data.document.title, 'ملاحظات 📄');
});

test('a corrupted .docx returns 400 with a clear message', async () => {
  const alice = await login('alice@example.com');
  const res = await importFile(alice, 'bad.docx', 'this is definitely not a zip file');
  assert.equal(res.status, 400);
  assert.equal(res.data.error, 'Could not read this .docx file.');
});

test('a file over the 5 MB upload limit returns 413', async () => {
  const alice = await login('alice@example.com');
  const res = await importFile(alice, 'big.txt', 'a'.repeat(5 * 1024 * 1024 + 1));
  assert.equal(res.status, 413);
  assert.match(res.data.error, /5 MB/);
});

test('share list is owner-only: editors and viewers get 403, others 404', async () => {
  const alice = await login('alice@example.com');
  const bob = await login('bob@example.com');
  const carol = await login('carol@example.com');
  const { id } = (await api('/documents', { token: alice, method: 'POST', body: { title: 'Members' } })).data.document;

  assert.equal((await api(`/documents/${id}/shares`, { token: bob })).status, 404);
  await api(`/documents/${id}/shares`, { token: alice, method: 'POST', body: { email: 'bob@example.com', role: 'viewer' } });
  await api(`/documents/${id}/shares`, { token: alice, method: 'POST', body: { email: 'carol@example.com', role: 'editor' } });

  assert.equal((await api(`/documents/${id}/shares`, { token: bob })).status, 403);
  assert.equal((await api(`/documents/${id}/shares`, { token: carol })).status, 403);
  const owner = await api(`/documents/${id}/shares`, { token: alice });
  assert.equal(owner.status, 200);
  assert.equal(owner.data.shares.length, 2);
});

test('sends security headers and no X-Powered-By', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.headers.get('x-powered-by'), null);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
  assert.match(csp, /img-src 'self' data:/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

async function withLimitedServer(fn) {
  const limited = createApp(openDb(':memory:'), { rateLimits: true });
  const srv = await new Promise((resolve) => {
    const s = limited.listen(0, () => resolve(s));
  });
  try {
    await fn(`http://127.0.0.1:${srv.address().port}/api`);
  } finally {
    srv.close();
  }
}

test('rate limits per client IP from cf-connecting-ip (limits enabled for this test only)', async () => {
  await withLimitedServer(async (url) => {
    const failedLogin = (ip) =>
      fetch(`${url}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
        body: JSON.stringify({ email: 'attacker@example.com' }),
      });
    for (let i = 0; i < 20; i++) assert.equal((await failedLogin('203.0.113.10')).status, 401);
    const blocked = await failedLogin('203.0.113.10');
    assert.equal(blocked.status, 429);
    assert.match((await blocked.json()).error, /Too many requests/);
    // Another client (different cf-connecting-ip) arriving through the same proxy IP is not blocked.
    assert.equal((await failedLogin('198.51.100.20')).status, 401);
  });
});

test('falls back to req.ip when cf-connecting-ip is missing or not an IP', async () => {
  await withLimitedServer(async (url) => {
    const login = (headers = {}) =>
      fetch(`${url}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ email: 'alice@example.com' }),
      });
    for (let i = 0; i < 10; i++) assert.equal((await login()).status, 200);
    for (let i = 0; i < 10; i++) assert.equal((await login({ 'cf-connecting-ip': 'not-an-ip' })).status, 200);
    assert.equal((await login()).status, 429);
  });
});

test('API responses are camelCase and expose no internal ids', async () => {
  const alice = await login('alice@example.com');
  const bob = await login('bob@example.com');
  const { id } = (await api('/documents', { token: alice, method: 'POST', body: { title: 'Shape' } })).data.document;
  await api(`/documents/${id}/shares`, { token: alice, method: 'POST', body: { email: 'bob@example.com', role: 'editor' } });

  const noSnake = (obj) => Object.keys(obj).every((k) => !k.includes('_'));
  const doc = (await api(`/documents/${id}`, { token: bob })).data.document;
  assert.deepEqual(Object.keys(doc).sort(), ['access', 'content', 'createdAt', 'id', 'ownerName', 'title', 'updatedAt', 'version']);
  assert.equal(doc.ownerName, 'Alice Owner');

  const aliceList = (await api('/documents', { token: alice })).data;
  const owned = aliceList.owned.find((d) => d.id === id);
  assert.deepEqual(owned, { id, title: 'Shape', updatedAt: owned.updatedAt, version: 1, shareCount: 1, access: 'owner' });
  const shared = (await api('/documents', { token: bob })).data.shared.find((d) => d.id === id);
  assert.deepEqual(shared, { id, title: 'Shape', updatedAt: shared.updatedAt, version: 1, ownerName: 'Alice Owner', access: 'editor' });
  assert.ok([...aliceList.owned, ...aliceList.shared].every(noSnake));

  const users = (await api('/users', { token: alice })).data.users;
  assert.deepEqual(users, [
    { email: 'bob@example.com', name: 'Bob Reviewer' },
    { email: 'carol@example.com', name: 'Carol Editor' },
  ]);
  assert.deepEqual((await api('/me', { token: alice })).data.user, { email: 'alice@example.com', name: 'Alice Owner' });

  const shares = (await api(`/documents/${id}/shares`, { token: alice })).data.shares;
  assert.deepEqual(shares, [{ userId: 'u_bob', email: 'bob@example.com', name: 'Bob Reviewer', role: 'editor' }]);
});

test('malformed JSON returns 400 "Invalid JSON body"', async () => {
  const alice = await login('alice@example.com');
  const res = await fetch(`${base}/documents`, {
    method: 'POST',
    headers: { authorization: `Bearer ${alice}`, 'content-type': 'application/json' },
    body: '{"title":',
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Invalid JSON body' });
});

test('sessions expire after 7 days and expired rows are purged on login', async () => {
  const token = await login('carol@example.com');
  assert.equal((await api('/me', { token })).status, 200);

  db.prepare("UPDATE sessions SET created_at = datetime('now', '-8 days') WHERE token = ?").run(token);
  const expired = await api('/me', { token });
  assert.equal(expired.status, 401);

  // A session just inside the window still works.
  const fresh = await login('carol@example.com');
  db.prepare("UPDATE sessions SET created_at = datetime('now', '-6 days') WHERE token = ?").run(fresh);
  assert.equal((await api('/me', { token: fresh })).status, 200);

  // The expired row was deleted by the login above.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token = ?').get(token).n, 0);
});
