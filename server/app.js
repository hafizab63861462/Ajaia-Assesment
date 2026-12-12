import express from 'express';
import multer from 'multer';
import helmet from 'helmet';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { randomBytes, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileToHtml, SUPPORTED_EXTENSIONS } from './importers.js';
import { sanitizeDocHtml } from './sanitize.js';

const MAX_TITLE = 200;
const MAX_CONTENT_BYTES = 2 * 1024 * 1024; // 2 MB of HTML
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB file
const SESSION_TTL = '-7 days'; // SQLite datetime modifier

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function createApp(db, { staticDir, rateLimits = process.env.NODE_ENV !== 'test' } = {}) {
  const app = express();
  // Keep `db` reachable: node:sqlite finalizes prepared statements when DatabaseSync is garbage-collected.
  app.locals.db = db;
  // Render (and most PaaS) put one proxy in front of us; use its X-Forwarded-For for client IPs.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          // TipTap/ProseMirror and React set inline style attributes.
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    })
  );
  app.use(express.json({ limit: '3mb' }));
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES },
    // busboy decodes filenames as latin1 by default, which garbles non-ASCII names.
    defParamCharset: 'utf8',
  });

  // Behind Render + Cloudflare, req.ip rotates between proxy IPs. Cloudflare sets (and overwrites)
  // cf-connecting-ip with the real client IP, so key on that when present. Note: a client that can
  // reach the server without passing through Cloudflare could set this header itself.
  const clientKey = (req) => {
    const cf = req.get('cf-connecting-ip')?.trim();
    return ipKeyGenerator(cf && isIP(cf) ? cf : req.ip);
  };
  const limiter = (limit) =>
    rateLimit({
      keyGenerator: clientKey,
      windowMs: 60 * 1000,
      limit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      skip: () => !rateLimits,
      message: { error: 'Too many requests. Please wait a minute and try again.' },
    });
  const loginLimiter = limiter(20);
  const importLimiter = limiter(30);

  const q = {
    userByEmail: db.prepare('SELECT id, email, name FROM users WHERE email = ?'),
    userBySession: db.prepare(
      `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.created_at > datetime('now', '${SESSION_TTL}')`
    ),
    purgeExpiredSessions: db.prepare(`DELETE FROM sessions WHERE created_at <= datetime('now', '${SESSION_TTL}')`),
    createSession: db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
    otherUsers: db.prepare('SELECT email, name FROM users WHERE id != ? ORDER BY name'),
    doc: db.prepare(
      'SELECT d.*, u.name AS owner_name FROM documents d JOIN users u ON u.id = d.owner_id WHERE d.id = ?'
    ),
    share: db.prepare('SELECT role FROM shares WHERE document_id = ? AND user_id = ?'),
    owned: db.prepare(
      `SELECT d.id, d.title, d.updated_at, d.version,
              (SELECT COUNT(*) FROM shares s WHERE s.document_id = d.id) AS share_count
       FROM documents d WHERE d.owner_id = ? ORDER BY d.updated_at DESC`
    ),
    sharedWithMe: db.prepare(
      `SELECT d.id, d.title, d.updated_at, d.version, u.name AS owner_name, s.role
       FROM shares s JOIN documents d ON d.id = s.document_id JOIN users u ON u.id = d.owner_id
       WHERE s.user_id = ? ORDER BY d.updated_at DESC`
    ),
    insertDoc: db.prepare('INSERT INTO documents (id, owner_id, title, content) VALUES (?, ?, ?, ?)'),
    updateDoc: db.prepare(
      "UPDATE documents SET title = ?, content = ?, version = version + 1, updated_at = datetime('now') WHERE id = ? AND version = ?"
    ),
    deleteDoc: db.prepare('DELETE FROM documents WHERE id = ?'),
    sharesFor: db.prepare(
      `SELECT u.id AS user_id, u.email, u.name, s.role FROM shares s JOIN users u ON u.id = s.user_id
       WHERE s.document_id = ? ORDER BY u.name`
    ),
    upsertShare: db.prepare(
      `INSERT INTO shares (document_id, user_id, role) VALUES (?, ?, ?)
       ON CONFLICT (document_id, user_id) DO UPDATE SET role = excluded.role`
    ),
    deleteShare: db.prepare('DELETE FROM shares WHERE document_id = ? AND user_id = ?'),
  };

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  function requireAuth(req, _res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const user = token && q.userBySession.get(token);
    if (!user) return next(new HttpError(401, 'Not signed in'));
    req.user = user;
    req.token = token;
    next();
  }

  /** Load a document and resolve the caller's access level: 'owner' | 'editor' | 'viewer'. */
  function loadDoc(req, need) {
    const doc = q.doc.get(req.params.id);
    if (!doc) throw new HttpError(404, 'Document not found');
    let access = null;
    if (doc.owner_id === req.user.id) access = 'owner';
    else access = q.share.get(doc.id, req.user.id)?.role ?? null;
    // Don't leak existence of documents the caller can't see.
    if (!access) throw new HttpError(404, 'Document not found');
    const rank = { viewer: 1, editor: 2, owner: 3 };
    if (rank[access] < rank[need]) throw new HttpError(403, `This action requires ${need} access`);
    return { doc, access };
  }

  function validateTitle(title) {
    if (typeof title !== 'string') throw new HttpError(400, 'Title must be a string');
    const t = title.trim();
    if (!t) throw new HttpError(400, 'Title cannot be empty');
    if (t.length > MAX_TITLE) throw new HttpError(400, `Title must be at most ${MAX_TITLE} characters`);
    return t;
  }

  function validateContent(content) {
    if (typeof content !== 'string') throw new HttpError(400, 'Content must be an HTML string');
    if (Buffer.byteLength(content) > MAX_CONTENT_BYTES) throw new HttpError(413, 'Document is too large');
    // All stored HTML goes through the allow-list, whichever route wrote it.
    return sanitizeDocHtml(content);
  }

  // ---- response serializers: camelCase, no internal ids beyond what the client needs ----
  const serializeDoc = (doc, access) => ({
    id: doc.id,
    title: doc.title,
    content: doc.content,
    version: doc.version,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    access,
    ownerName: doc.owner_name,
  });
  const serializeOwned = (row) => ({
    id: row.id,
    title: row.title,
    updatedAt: row.updated_at,
    version: row.version,
    shareCount: row.share_count,
    access: 'owner',
  });
  const serializeShared = (row) => ({
    id: row.id,
    title: row.title,
    updatedAt: row.updated_at,
    version: row.version,
    ownerName: row.owner_name,
    access: row.role,
  });
  const serializeShare = (row) => ({ userId: row.user_id, email: row.email, name: row.name, role: row.role });
  const serializeUser = (u) => ({ email: u.email, name: u.name });
  const sharesOf = (docId) => q.sharesFor.all(docId).map(serializeShare);

  // ---- auth (mocked: seeded users, sign in by email, no password) ----
  app.post('/api/login', loginLimiter, (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const user = q.userByEmail.get(email);
    if (!user) throw new HttpError(401, 'Unknown user. Use one of the seeded accounts.');
    q.purgeExpiredSessions.run();
    const token = randomBytes(24).toString('hex');
    q.createSession.run(token, user.id);
    res.json({ token, user: serializeUser(user) });
  });

  app.post('/api/logout', requireAuth, (req, res) => {
    q.deleteSession.run(req.token);
    res.status(204).end();
  });

  app.get('/api/me', requireAuth, (req, res) => res.json({ user: serializeUser(req.user) }));
  app.get('/api/users', requireAuth, (req, res) => res.json({ users: q.otherUsers.all(req.user.id).map(serializeUser) }));

  // ---- documents ----
  app.get('/api/documents', requireAuth, (req, res) => {
    res.json({
      owned: q.owned.all(req.user.id).map(serializeOwned),
      shared: q.sharedWithMe.all(req.user.id).map(serializeShared),
    });
  });

  app.post('/api/documents', requireAuth, (req, res) => {
    const title = validateTitle(req.body?.title ?? 'Untitled document');
    const content = validateContent(req.body?.content ?? '');
    const id = randomUUID();
    q.insertDoc.run(id, req.user.id, title, content);
    res.status(201).json({ document: serializeDoc(q.doc.get(id), 'owner') });
  });

  app.get('/api/documents/:id', requireAuth, (req, res) => {
    const { doc, access } = loadDoc(req, 'viewer');
    res.json({ document: serializeDoc(doc, access) });
  });

  app.patch('/api/documents/:id', requireAuth, (req, res) => {
    const { doc, access } = loadDoc(req, 'editor');
    const title = req.body?.title !== undefined ? validateTitle(req.body.title) : doc.title;
    const content = req.body?.content !== undefined ? validateContent(req.body.content) : doc.content;
    const baseVersion = req.body?.baseVersion;
    if (baseVersion !== undefined && !Number.isInteger(baseVersion)) {
      throw new HttpError(400, 'baseVersion must be an integer');
    }
    const conflict = () =>
      new HttpError(409, 'This document was changed by someone else.', {
        document: serializeDoc(q.doc.get(doc.id), access),
      });
    if (baseVersion !== undefined && baseVersion !== doc.version) throw conflict();
    // The WHERE version = ? guard keeps the check-and-update atomic.
    const { changes } = q.updateDoc.run(title, content, doc.id, doc.version);
    if (changes === 0) throw conflict();
    res.json({ document: serializeDoc(q.doc.get(doc.id), access) });
  });

  app.delete('/api/documents/:id', requireAuth, (req, res) => {
    const { doc } = loadDoc(req, 'owner');
    q.deleteDoc.run(doc.id);
    res.status(204).end();
  });

  // ---- sharing (owner only) ----
  app.get('/api/documents/:id/shares', requireAuth, (req, res) => {
    const { doc } = loadDoc(req, 'owner');
    res.json({ shares: sharesOf(doc.id) });
  });

  app.post('/api/documents/:id/shares', requireAuth, (req, res) => {
    const { doc } = loadDoc(req, 'owner');
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = req.body?.role ?? 'editor';
    if (!['viewer', 'editor'].includes(role)) throw new HttpError(400, 'Role must be "viewer" or "editor"');
    const target = q.userByEmail.get(email);
    if (!target) throw new HttpError(404, `No user with email "${email}"`);
    if (target.id === doc.owner_id) throw new HttpError(400, 'The owner already has access');
    q.upsertShare.run(doc.id, target.id, role);
    res.status(201).json({ shares: sharesOf(doc.id) });
  });

  app.delete('/api/documents/:id/shares/:userId', requireAuth, (req, res) => {
    const { doc } = loadDoc(req, 'owner');
    q.deleteShare.run(doc.id, req.params.userId);
    res.json({ shares: sharesOf(doc.id) });
  });

  // ---- file import: .txt / .md / .docx -> new document ----
  app.post(
    '/api/import',
    importLimiter,
    requireAuth,
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new HttpError(400, `Attach a file (${SUPPORTED_EXTENSIONS.join(', ')})`);
      const { title, html } = await fileToHtml(req.file.originalname, req.file.buffer);
      const id = randomUUID();
      q.insertDoc.run(id, req.user.id, validateTitle(title.slice(0, MAX_TITLE)), validateContent(html));
      res.status(201).json({ document: serializeDoc(q.doc.get(id), 'owner') });
    })
  );

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  // ---- static client ----
  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(join(staticDir, 'index.html')));
  }

  // ---- errors ----
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is larger than 5 MB' });
      return res.status(400).json({ error: err.message });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.message, ...(status < 500 && err.extra) });
  });

  return app;
}
