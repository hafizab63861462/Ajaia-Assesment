import { useState } from 'react';
import { api, setToken } from './api.js';

const SEEDED = [
  { email: 'alice@example.com', name: 'Alice Owner' },
  { email: 'bob@example.com', name: 'Bob Reviewer' },
  { email: 'carol@example.com', name: 'Carol Editor' },
];

export default function Login({ onLogin }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const signIn = async (email) => {
    setBusy(true);
    setError('');
    try {
      const { token, user } = await api('/login', { method: 'POST', body: { email } });
      setToken(token);
      onLogin(user);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center">
      <div className="card login">
        <h1>
          <span className="logo">▤</span> Ajaia Docs
        </h1>
        <p className="muted">
          Demo sign-in: pick a seeded account. Open a second browser (or a private window) as another user to try
          sharing.
        </p>
        <div className="user-pick">
          {SEEDED.map((u) => (
            <button key={u.email} className="btn user" disabled={busy} onClick={() => signIn(u.email)}>
              <span className="avatar">{u.name[0]}</span>
              <span>
                <strong>{u.name}</strong>
                <br />
                <span className="muted small">{u.email}</span>
              </span>
            </button>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
