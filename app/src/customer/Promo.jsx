import { useNavigate } from 'react-router-dom';
import { useSession, useLoad, useToast } from '../lib/session.jsx';
import { rupiah, SERVICE_UI } from '../lib/format.js';
import { Header, Spinner, Empty } from '../components/ui.jsx';
import { BottomNav } from './CustomerApp.jsx';

export default function Promo() {
  const { api } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const promos = useLoad(() => api.get('/promos'), []);
  const copy = async (code) => { try { await navigator.clipboard.writeText(code); toast(`Kode ${code} disalin`); } catch { toast(`Kode: ${code}`); } };
  return (
    <div className="page with-nav">
      <Header title="Promo" back={false} />
      {promos.loading && !promos.data ? <Spinner /> : (promos.data || []).map((p) => (
        <div key={p.code} className="promo-card">
          <div className="promo-top"><span className="promo-art">{SERVICE_UI[p.service]?.icon || '🎁'}</span><div><b>{p.title}</b><small>{p.description}</small></div></div>
          <div className="promo-bottom">
            <span className="code">{p.code}</span>
            <small className="muted">{p.minSpend ? `Min. ${rupiah(p.minSpend)}` : 'Tanpa minimum'}</small>
            <button className="link" onClick={() => copy(p.code)}>Salin</button>
            {p.service && <button className="link" onClick={() => nav(SERVICE_UI[p.service].to)}>Pakai</button>}
          </div>
        </div>
      ))}
      {promos.data?.length === 0 && <Empty icon="🎁" title="Belum ada promo" />}
      <BottomNav />
    </div>
  );
}
