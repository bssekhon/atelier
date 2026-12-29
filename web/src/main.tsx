import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useEffect, useState } from 'react';
import { api, User } from './api';
import { navigate, usePath } from './router';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Users } from './pages/Users';
import { EditorPage } from './editor/EditorPage';
import { Present } from './pages/Present';
import { Reviews, ReviewPage } from './pages/Reviews';
import { Sites } from './pages/Sites';
import { History } from './pages/History';
import { NotificationSettings } from './pages/NotificationSettings';
import { Fonts } from './pages/Fonts';
import './styles.css';

function App() {
  const path = usePath();
  const [me, setMe] = useState<User | null | undefined>(undefined);
  useEffect(() => { api.me().then(setMe, () => setMe(null)); }, []);
  const route = path.split('?')[0];

  if (me === undefined) return <div className="loading">Loading…</div>;
  if (route === '/login' || !me) {
    if (route !== '/login') { navigate('/login?next=' + encodeURIComponent(path), true); return null; }
    return <Login onSignedIn={(u) => { flushSync(() => setMe(u)); navigate(new URLSearchParams(location.search).get('next') || '/', true); }} />;
  }
  const file = /^\/files\/([0-9a-f-]{36})$/.exec(route);
  if (file) return <EditorPage key={file[1]} fileId={file[1]} me={me} />;
  const present = /^\/present\/([0-9a-f-]{36})$/.exec(route);
  if (present) return <Present key={present[1]} fileId={present[1]} />;
  if (route === '/users' && me.role === 'Admin') return <Users me={me} />;
  if (route === '/sites' && me.role === 'Admin') return <Sites />;
  if (route === '/notifications' && me.role === 'Admin') return <NotificationSettings />;
  if (route === '/fonts' && me.role === 'Admin') return <Fonts />;
  const history = /^\/files\/([0-9a-f-]{36})\/history$/.exec(route);
  if (history) return <History key={history[1]} fileId={history[1]} me={me} />;
  if (route === '/reviews') return <Reviews key={path} me={me} />;
  const review = /^\/reviews\/([0-9a-f-]{36})$/.exec(route);
  if (review) return <ReviewPage key={review[1]} id={review[1]} me={me} />;
  const project = /^\/projects\/([0-9a-f-]{36}|none)$/.exec(route);
  return <Dashboard me={me} project={project?.[1]} onSignedOut={() => setMe(null)} />;
}

createRoot(document.getElementById('root')!).render(<App />);
