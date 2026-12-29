import { useEffect, useRef, useState } from 'react';
import { api, AppNotification, User } from '../api';
import { navigate } from '../router';
import { Dialog } from '../pages/Users';

const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

/** The bell: unread notifications, checked every 30 seconds and when the window comes back. */
export function Bell({ me, dark }: { me: User; dark?: boolean }) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = () => api.notifications().then((r) => { setItems(r.items); setUnread(r.unread); }, () => {});
  useEffect(() => {
    void load();
    const t = window.setInterval(load, 30000);
    const focus = () => void load();
    window.addEventListener('focus', focus);
    return () => { window.clearInterval(t); window.removeEventListener('focus', focus); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const go = async (n: AppNotification) => {
    setOpen(false);
    if (!n.readUtc) { await api.markRead([n.id]).catch(() => {}); void load(); }
    if (n.url) navigate(n.url);
  };
  return (
    <div className={'bell' + (dark ? ' dark' : '')} ref={box}>
      <button className="icon bell-btn" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-expanded={open} title="Notifications" onClick={() => { setOpen(!open); if (!open) void load(); }}>
        🔔{unread > 0 && <span className="count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="bell-menu" role="menu" aria-label="Notifications">
          <div className="bell-head">
            <strong>Notifications</strong>
            <div className="grow" />
            {unread > 0 && <button className="link-plain small" onClick={async () => { await api.markRead(); void load(); }}>Mark all read</button>}
            <button className="link-plain small" onClick={() => { setOpen(false); setSettings(true); }}>Settings</button>
          </div>
          {items.length === 0 ? <p className="muted small pad">Nothing yet. You'll hear about reviews you're part of and versions being restored.</p> : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button role="menuitem" className={'bell-item' + (n.readUtc ? '' : ' unread')} onClick={() => void go(n)}>
                    <span className="bell-title">{n.title}</span>
                    {n.text && <span className="bell-text">{n.text}</span>}
                    <span className="muted small">{ago(n.createdUtc)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {settings && <MyNotifications me={me} onClose={() => setSettings(false)} />}
    </div>
  );
}

/** Your own notification settings: where emails go and whether you want them. */
export function MyNotifications({ me, onClose }: { me: User; onClose: () => void }) {
  const [email, setEmail] = useState(me.email);
  const [on, setOn] = useState(me.emailNotifications);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { const u = await api.myNotifications({ email: email.trim(), emailNotifications: on }); Object.assign(me, u); setMsg('Saved.'); } catch (err) { setError((err as Error).message); }
  };
  return (
    <Dialog title="Notifications" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <p className="muted small">You always see notifications under the bell: reviews you asked for, were asked to look at or took part in, and versions restored on parts you work on. Email copies them to you.</p>
        <label>Email address<input type="email" value={email} placeholder="you@example.com" onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Email me notifications</label>
        {msg && <p className="small">{msg}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={async () => { try { await api.testNotification(); setMsg('Sent a test: look under the bell (and your inbox if email is set up).'); } catch (e) { setError((e as Error).message); } }} disabled={me.role !== 'Admin'} title={me.role === 'Admin' ? '' : 'Admins can send tests'}>Send me a test</button>
          <div className="grow" />
          <button type="button" onClick={onClose}>Close</button><button className="primary">Save</button>
        </div>
      </form>
    </Dialog>
  );
}
