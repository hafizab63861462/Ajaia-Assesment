import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { navigate } from './App.jsx';

const ACCEPT = '.txt,.md,.docx';

function formatDate(s) {
  // SQLite datetime('now') is UTC without a zone marker.
  return new Date(s.replace(' ', 'T') + 'Z').toLocaleString();
}

export default function DocList() {
  const [docs, setDocs] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const load = () =>
    api('/documents')
      .then(setDocs)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    setBusy(true);
    try {
      const { document } = await api('/documents', { method: 'POST', body: { title: 'Untitled document' } });
      navigate(`/doc/${document.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const onImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const { document } = await api('/import', { method: 'POST', form });
      navigate(`/doc/${document.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const remove = async (doc) => {
    if (!confirm(`Delete "${doc.title}"? This cannot be undone.`)) return;
    try {
      await api(`/documents/${doc.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <main className="list-page">
      <div className="list-actions">
        <button className="btn primary" onClick={create} disabled={busy}>
          + New document
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()} disabled={busy}>
          ⇪ Import file
        </button>
        <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={onImport} />
        <span className="muted small">Import supports .txt, .md and .docx (max 5 MB). It creates a new document.</span>
      </div>
      {error && <p className="error">{error}</p>}
      {!docs ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <Section
            title="My documents"
            empty="No documents yet. Create one or import a file."
            docs={docs.owned}
            render={(d) => (
              <>
                <span className="badge owner">Owner</span>
                {d.shareCount > 0 && <span className="badge">Shared with {d.shareCount}</span>}
                <button className="btn ghost small danger" onClick={() => remove(d)}>
                  Delete
                </button>
              </>
            )}
          />
          <Section
            title="Shared with me"
            empty="Nothing has been shared with you yet."
            docs={docs.shared}
            render={(d) => (
              <>
                <span className="muted small">from {d.ownerName}</span>
                <span className={`badge ${d.access}`}>{d.access === 'editor' ? 'Can edit' : 'View only'}</span>
              </>
            )}
          />
        </>
      )}
    </main>
  );
}

function Section({ title, docs, empty, render }) {
  return (
    <section>
      <h2>{title}</h2>
      {docs.length === 0 ? (
        <p className="muted empty">{empty}</p>
      ) : (
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.id}>
              <a href={`#/doc/${d.id}`} className="doc-link">
                <span className="doc-icon">▤</span>
                <span className="doc-title">{d.title}</span>
              </a>
              <span className="muted small">Edited {formatDate(d.updatedAt)}</span>
              <span className="doc-meta">{render(d)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
