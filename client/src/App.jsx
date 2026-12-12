import { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import Login from './Login.jsx';
import DocList from './DocList.jsx';
import Editor from './Editor.jsx';

/** Minimal hash router: "#/" = list, "#/doc/:id" = editor. */
function useRoute() {
  const parse = () => {
    const m = window.location.hash.match(/^#\/doc\/([\w-]+)/);
    return m ? { name: 'doc', id: m[1] } : { name: 'list' };
  };
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const navigate = (path) => {
  window.location.hash = path;
};

export default function App() {
  const route = useRoute();
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(!!getToken());

  useEffect(() => {
    if (!getToken()) return;
    api('/me')
      .then((d) => setUser(d.user))
      .catch(() => setToken(null))
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const onExpired = () => setUser(null);
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, []);

  const logout = async () => {
    await api('/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setUser(null);
    navigate('/');
  };

  if (checking) return <div className="center muted">Loading…</div>;
  if (!user) return <Login onLogin={setUser} />;

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="logo">▤</span> Ajaia Docs
        </a>
        <div className="topbar-right">
          <span className="avatar" title={user.email}>
            {user.name[0]}
          </span>
          <span className="muted">{user.name}</span>
          <button className="btn ghost" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      {route.name === 'doc' ? <Editor key={route.id} id={route.id} user={user} /> : <DocList user={user} />}
    </div>
  );
}
