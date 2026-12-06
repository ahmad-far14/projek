import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../lib/session.jsx';
import { rupiah, SERVICE_UI } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Header } from '../components/ui.jsx';

export default function Search() {
  const { api } = useSession();
  const [q, setQ] = useState('');
  const [r, setR] = useState(null);
  useEffect(() => {
    if (q.trim().length < 2) { setR(null); return; }
    const t = setTimeout(() => api.get(`/search?q=${encodeURIComponent(q)}`).then(setR).catch(() => setR(null)), 250);
    return () => clearTimeout(t);
  }, [q, api]);
  const nothing = r && !r.services.length && !r.merchants.length && !r.products.length;
  return (
    <div className="page">
      <Header title="Cari" />
      <div className="pad-x"><div className="search-input"><Icon name="search" size={18} /><input autoFocus placeholder="Cari layanan, makanan, toko…" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
      {!r && <p className="muted pad">Coba: “kopi”, “geprek”, “beras”, “pulsa”.</p>}
      {nothing && <p className="muted pad">Tidak ada hasil untuk “{q}”.</p>}
      {r?.services.length > 0 && <p className="section-label pad-x">Layanan</p>}
      {r?.services.map((s) => <Link key={s.key} to={SERVICE_UI[s.key].to} className="merchant-row"><span className="merchant-img">{SERVICE_UI[s.key].icon}</span><span className="grow"><b>{s.name}</b><small className="muted">{s.label}</small></span></Link>)}
      {r?.merchants.length > 0 && <p className="section-label pad-x">Toko & Resto</p>}
      {r?.merchants.map((m) => <Link key={m.id} to={`/merchant/${m.id}`} className="merchant-row"><span className="merchant-img">{m.image}</span><span className="grow"><b>{m.name}</b><small className="muted">{m.tags}</small></span></Link>)}
      {r?.products.length > 0 && <p className="section-label pad-x">Menu & Produk</p>}
      {r?.products.map((p) => <Link key={p.id} to={`/merchant/${p.merchantId}`} className="merchant-row"><span className="merchant-img">{p.image}</span><span className="grow"><b>{p.name}</b><small className="muted">{p.merchantName}</small></span><b>{rupiah(p.price)}</b></Link>)}
    </div>
  );
}
