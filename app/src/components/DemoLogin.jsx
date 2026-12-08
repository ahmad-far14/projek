import { useEffect, useState } from 'react';
import { createApi } from '../lib/api.js';

// Which app (token namespace + start page) each demo account opens in.
const TARGET = { customer: ['customer', '/'], driver: ['driver', '/driver'], admin: ['admin', '/admin'] };
const ICON = { customer: '🧑', driverBike: '🏍️', driverCar: '🚗', admin: '🛠️', root: '👑' };

/** "Masuk sebagai ..." buttons. Rendered only when the server runs in demo mode. */
export default function DemoLogin() {
  const [accounts, setAccounts] = useState(null);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    createApi('demo').get('/auth/demo').then((r) => setAccounts(r.accounts)).catch(() => setAccounts([]));
  }, []);
  if (!accounts?.length) return null;
  const go = async (a) => {
    setBusy(a.key); setErr(null);
    try {
      const r = await createApi('demo').post('/auth/demo-login', { as: a.key });
      const [ns, path] = TARGET[r.user.role] || TARGET.customer;
      createApi(ns).setToken(r.token);
      if (ns === 'customer') localStorage.setItem('projek.onboarded', '1'); // straight to the home screen
      window.location.assign(path);
    } catch (e) { setErr(e.message); setBusy(null); }
  };
  return (
    <div className="demo-login">
      <div className="demo-login-head"><b>Coba sebagai</b><small>Mode demo – tanpa kata sandi</small></div>
      <div className="demo-login-grid">
        {accounts.map((a) => (
          <button key={a.key} type="button" disabled={!!busy} onClick={() => go(a)} title={a.desc}>
            <span className="demo-ico">{busy === a.key ? <span className="spinner" /> : ICON[a.key]}</span>
            <span>{a.label}</span>
          </button>
        ))}
      </div>
      {err && <small className="demo-err">{err}</small>}
    </div>
  );
}
