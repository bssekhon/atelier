import { useState } from 'react';
import { api, User } from '../api';

export function Login({ onSignedIn }: { onSignedIn: (u: User) => void }) {
  const [userName, setUserName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { onSignedIn(await api.login(userName, password)); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="login">
      <form onSubmit={submit} className="login-card">
        <div className="brand big"><span className="logo" aria-hidden>◆</span> Atelier</div>
        <label>User name<input autoFocus autoComplete="username" value={userName} onChange={(e) => setUserName(e.target.value)} /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !userName || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
