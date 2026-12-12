import { useEffect, useState } from 'react';
import { api } from './api.js';

export default function ShareDialog({ docId, user, onClose }) {
  const [shares, setShares] = useState([]);
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('editor');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/documents/${docId}/shares`).then((d) => setShares(d.shares)).catch((e) => setError(e.message));
    api('/users').then((d) => setUsers(d.users)).catch(() => {});
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docId, onClose]);

  const share = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setError('');
    try {
      const d = await api(`/documents/${docId}/shares`, { method: 'POST', body: { email, role } });
      setShares(d.shares);
      setEmail('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (s, newRole) => {
    try {
      const d = await api(`/documents/${docId}/shares`, { method: 'POST', body: { email: s.email, role: newRole } });
      setShares(d.shares);
    } catch (err) {
      setError(err.message);
    }
  };

  const revoke = async (s) => {
    try {
      const d = await api(`/documents/${docId}/shares/${encodeURIComponent(s.userId)}`, { method: 'DELETE' });
      setShares(d.shares);
    } catch (err) {
      setError(err.message);
    }
  };

  // The server already excludes the current user from /api/users.
  const candidates = users.filter((u) => !shares.some((s) => s.email === u.email));

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="card modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Share document">
        <h2>Share document</h2>
        <form onSubmit={share} className="share-form">
          <input
            list="share-users"
            type="email"
            placeholder="Email, e.g. bob@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
          <datalist id="share-users">
            {candidates.map((u) => (
              <option key={u.email} value={u.email}>
                {u.name}
              </option>
            ))}
          </datalist>
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Access level">
            <option value="editor">Can edit</option>
            <option value="viewer">Can view</option>
          </select>
          <button className="btn primary" disabled={busy || !email.trim()}>
            Share
          </button>
        </form>
        {error && <p className="error">{error}</p>}
        <h3>People with access</h3>
        <ul className="share-list">
          <li>
            <span className="avatar">{user.name[0]}</span>
            <span className="grow">
              {user.name} (you)
              <br />
              <span className="muted small">{user.email}</span>
            </span>
            <span className="muted small">Owner</span>
          </li>
          {shares.map((s) => (
            <li key={s.userId}>
              <span className="avatar">{s.name[0]}</span>
              <span className="grow">
                {s.name}
                <br />
                <span className="muted small">{s.email}</span>
              </span>
              <select value={s.role} onChange={(e) => changeRole(s, e.target.value)} aria-label={`Access for ${s.name}`}>
                <option value="editor">Can edit</option>
                <option value="viewer">Can view</option>
              </select>
              <button className="btn ghost small danger" onClick={() => revoke(s)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
