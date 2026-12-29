import { useEffect, useState } from 'react';
import { AccessTokenInfo, api } from '../api';
import { Dialog } from './Users';

/** Read-only access tokens for programs, such as Keystone connecting to Atelier's MCP server. */
export function TokensDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<AccessTokenInfo[]>([]);
  const [name, setName] = useState('Keystone');
  const [days, setDays] = useState('365');
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = () => api.tokens().then(setList, (e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try { const t = await api.createToken(name, days ? +days : null); setCreated(t.token); load(); } catch (err) { setError((err as Error).message); }
  };
  const url = `${location.origin}/mcp`;
  return (
    <Dialog title="Access tokens" onClose={onClose} wide>
      <div className="form">
        <p className="muted">Programs use a token to read published libraries over MCP. Tokens can only read, and act as you. Add Atelier in Keystone under <strong>Design</strong> with:</p>
        <div className="row"><span className="label-cell">MCP URL</span><code className="token-secret grow">{url}</code><button type="button" onClick={() => void navigator.clipboard.writeText(url)}>Copy</button></div>
        {created && (
          <div className="form">
            <p><strong>Copy this token now.</strong> It won't be shown again.</p>
            <div className="row"><code className="token-secret grow">{created}</code><button type="button" onClick={() => void navigator.clipboard.writeText(created)}>Copy</button></div>
          </div>
        )}
        <form onSubmit={create} className="row">
          <input aria-label="Token name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, such as Keystone" />
          <select aria-label="Expires" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">Never expires</option>
          </select>
          <button className="primary" disabled={!name.trim()}>Create token</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <table className="table">
          <thead><tr><th>Name</th><th>Token</th><th>Owner</th><th>Last used</th><th>Expires</th><th /></tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={6} className="muted">No tokens yet.</td></tr>}
            {list.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td><td><code>{t.prefix}…</code></td><td>{t.owner}</td>
                <td>{t.lastUsedUtc ? new Date(t.lastUsedUtc).toLocaleString() : 'Never'}</td>
                <td>{t.expiresUtc ? new Date(t.expiresUtc).toLocaleDateString() : 'Never'}</td>
                <td><button className="danger" onClick={async () => { if (confirm(`Revoke "${t.name}"? Programs using it stop working at once.`)) { await api.revokeToken(t.id); load(); } }}>Revoke</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}
