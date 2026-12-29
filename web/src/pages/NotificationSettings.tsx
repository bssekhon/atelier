import { useEffect, useState } from 'react';
import { api, NotificationSettings as Settings, Webhook } from '../api';
import { linkProps } from '../router';

const KIND: Record<string, string> = {
  'review-requested': 'Review asked for', 'review-shared': 'Review shared', 'review-comment': 'Comment', 'changes-requested': 'Changes requested',
  'review-updated': 'Review updated', 'review-approved': 'Approved', 'review-withdrawn': 'Withdrawn', 'version-restored': 'Version restored',
};

/** Admins: the email server (read from settings) and chat webhooks (Slack, Teams, or any program). */
export function NotificationSettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [hooks, setHooks] = useState<Webhook[]>([]);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => api.notificationSettings().then((x) => { setS(x); setHooks(x.webhooks); }, (e) => setError(e.message));
  useEffect(() => { void load(); }, []);
  const save = async () => {
    setError(''); setMsg('');
    try { await api.saveWebhooks(hooks.map(({ last: _l, ...w }) => ({ ...w, id: w.id || '00000000-0000-0000-0000-000000000000' }))); setMsg('Saved.'); await load(); } catch (e) { setError((e as Error).message); }
  };
  const upd = (i: number, w: Partial<Webhook>) => setHooks(hooks.map((h, j) => (j === i ? { ...h, ...w } : h)));
  const test = async (w: Webhook) => {
    try { await api.testNotification(w.id); setMsg(`Sent a test to ${w.name}. Check the channel, then reload to see the result here.`); window.setTimeout(load, 4000); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="dashboard">
      <header className="topbar">
        <a className="brand" {...linkProps('/')}><span className="logo" aria-hidden>◆</span> Atelier</a>
        <div className="grow" />
        <a className="button" {...linkProps('/users')}>People</a>
        <a className="button" {...linkProps('/')}>Back to files</a>
      </header>
      <main className="files">
        <div className="files-head"><h1>Notifications</h1></div>
        {error && <p className="error" role="alert">{error}</p>}
        {msg && <p className="small" role="status">{msg}</p>}
        {!s ? <p className="muted">Loading…</p> : <>
          <h2 className="small-head">Email</h2>
          {s.email.configured
            ? <p>Sending through <code>{s.email.host}:{s.email.port}</code> from <code>{s.email.from}</code>.{s.email.last && <span className={s.email.last.error ? 'error' : 'muted'}> Last email {new Date(s.email.last.utc).toLocaleString()}: {s.email.last.error ?? 'sent'}.</span>}</p>
            : <p className="muted">Not set up. Add an SMTP server under <code>Atelier:Email</code> (Host, Port, UseSsl, User, Password, From) in appsettings or environment variables (<code>Atelier__Email__Host</code>…), then restart.</p>}
          <p className="muted small">Each person sets their address and whether they want emails from the bell → Settings; admins can set addresses on the People page.
            Links in emails and chats use <code>{s.publicUrl || '(the address people use; set Atelier:PublicUrl to fix it)'}</code>.</p>

          <h2 className="small-head">Chat and webhooks</h2>
          <p className="muted small">
            <strong>Slack</strong>: an incoming webhook URL (Slack app → Incoming Webhooks). <strong>Teams</strong>: in the channel, Workflows →
            “Post to a channel when a webhook request is received”, and paste its URL. <strong>JSON</strong>: the event as JSON for your own programs.
          </p>
          {hooks.length === 0 && <p className="muted">No webhooks yet.</p>}
          {hooks.map((w, i) => (
            <fieldset key={w.id || i} className="hook">
              <div className="row wrap">
                <label>Name<input value={w.name} onChange={(e) => upd(i, { name: e.target.value })} /></label>
                <label>Kind<select value={w.kind} onChange={(e) => upd(i, { kind: e.target.value as Webhook['kind'] })}><option value="slack">Slack</option><option value="teams">Microsoft Teams</option><option value="json">JSON</option></select></label>
                <label className="grow">URL<input value={w.url} placeholder="https://hooks.slack.com/services/…" onChange={(e) => upd(i, { url: e.target.value })} /></label>
              </div>
              <div className="row wrap small">
                <span>Post:</span>
                <label className="check"><input type="checkbox" checked={w.events.length === 0} onChange={(e) => upd(i, { events: e.target.checked ? [] : ['review-requested', 'review-approved'] })} /> everything</label>
                {w.events.length > 0 && s.kinds.map((k) => (
                  <label key={k} className="check"><input type="checkbox" checked={w.events.includes(k)} onChange={(e) => upd(i, { events: e.target.checked ? [...w.events, k] : w.events.filter((x) => x !== k) })} /> {KIND[k] ?? k}</label>
                ))}
              </div>
              <div className="row">
                <label className="check"><input type="checkbox" checked={w.enabled} onChange={(e) => upd(i, { enabled: e.target.checked })} /> On</label>
                {w.last && <span className={'small ' + (w.last.error ? 'error' : 'muted')}>Last post {new Date(w.last.utc).toLocaleString()}: {w.last.error ?? 'delivered'}</span>}
                <div className="grow" />
                <button disabled={!w.id || !s.webhooks.some((x) => x.id === w.id)} title="Save first" onClick={() => void test(w)}>Send a test</button>
                <button className="danger" onClick={() => setHooks(hooks.filter((_, j) => j !== i))}>Remove</button>
              </div>
            </fieldset>
          ))}
          <div className="row">
            <button onClick={() => setHooks([...hooks, { id: '', name: 'Design channel', url: '', kind: 'slack', events: [], enabled: true }])}>+ Add webhook</button>
            <button className="primary" onClick={() => void save()}>Save</button>
          </div>
        </>}
      </main>
    </div>
  );
}
