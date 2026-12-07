import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSession, useLoad, useSocketEvent } from '../lib/session.jsx';
import { rupiah, SERVICE_UI, statusLabel } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Logo, BrandName } from '../components/ui.jsx';
import PlacePicker from '../components/PlacePicker.jsx';
import { useSettings } from '../lib/theme.js';
import { BottomNav, useAddress } from './CustomerApp.jsx';

const HOME_SERVICES = [
  ['ride', 'ProjekRide', '(Ojek)'], ['car', 'ProjekCar', '(Mobil)'], ['food', 'ProjekFood', '(Makanan)'], ['send', 'ProjekSend', '(Kirim)'],
  ['mart', 'ProjekMart', '(Belanja)'], ['box', 'ProjekBox', '(Instan)'], ['pulsa', 'ProjekPulsa', '& Data'],
];

const BANNERS = [
  { title: 'Diskon\ns.d. 50%', sub: 'ProjekFood', code: 'FOOD50', art: '🍛', to: '/food' },
  { title: 'Hemat\nRp2.000', sub: 'ProjekRide', code: 'HEMAT2RB', art: '🛵', to: '/ride/ride' },
  { title: 'Diskon\n20%', sub: 'ProjekCar', code: 'CARHEMAT', art: '🚗', to: '/ride/car' },
];

export function ServiceTile({ k, name, sub, to }) {
  const ui = SERVICE_UI[k] || { icon: '•••', bg: '#F1F3F5' };
  return (
    <Link to={to || ui.to} className="service">
      <span className="service-icon" style={{ background: ui.bg }}>{ui.icon}</span>
      <span className="service-name">{name}</span>
      {sub && <span className="service-sub">{sub}</span>}
    </Link>
  );
}

export default function Home() {
  const { api, user, refreshUser } = useSession();
  const { address, setAddress } = useAddress();
  const nav = useNavigate();
  const [pick, setPick] = useState(false);
  const [banner, setBanner] = useState(0);
  const active = useLoad(() => api.get('/orders?scope=active'), []);
  const merchants = useLoad(() => api.get(`/merchants?category=food&lat=${address.lat}&lng=${address.lng}`), [address.lat, address.lng]);
  const promos = useLoad(() => api.get('/promos'), []);

  useEffect(() => { refreshUser().catch(() => {}); }, [refreshUser]);
  useEffect(() => { const t = setInterval(() => setBanner((b) => (b + 1) % BANNERS.length), 4000); return () => clearInterval(t); }, []);
  useSocketEvent('order:update', () => { active.reload(); refreshUser().catch(() => {}); });

  const { services: enabled, features } = useSettings();
  const b = BANNERS[banner];
  return (
    <div className="page with-nav">
      <div className="home-head">
        <div className="brand"><Logo size={34} /><span><BrandName /></span></div>
        <Link to="/pesanan" className="icon-btn white" aria-label="Notifikasi"><Icon name="bell" />{active.data?.length > 0 && <i className="badge-dot" />}</Link>
      </div>
      <div className="home-card">
        <h2>Halo, {user?.name?.split(' ')[0] || ''} 👋</h2>
        <button className="addr" onClick={() => setPick(true)}>
          <Icon name="pin" size={16} className="green" /><span className="ellipsis">{address.name}</span><Icon name="down" size={16} />
        </button>
        <div className="pay-card">
          <Link to="/pay" className="pay-bal">
            <span className="pay-logo">P</span>
            <span><small>ProjekPay</small><b>{rupiah(user?.balance ?? 0)}</b></span>
          </Link>
          <Link to="/pay?tab=topup" className="pay-act"><Icon name="topup" size={18} /><small>Top Up</small></Link>
          <Link to="/pay?tab=bayar" className="pay-act"><Icon name="pay" size={18} /><small>Bayar</small></Link>
          <Link to="/pay?tab=riwayat" className="pay-act"><Icon name="history" size={18} /><small>Riwayat</small></Link>
        </div>
      </div>

      {active.data?.length > 0 && (
        <div className="active-orders">
          {active.data.map((o) => (
            <Link key={o.id} to={`/order/${o.id}`} className="active-order">
              <span className="service-icon sm" style={{ background: SERVICE_UI[o.service]?.bg }}>{SERVICE_UI[o.service]?.icon}</span>
              <span className="grow"><b>{o.serviceName}</b><small>{statusLabel(o)}</small></span>
              <Icon name="chevron" size={18} />
            </Link>
          ))}
        </div>
      )}

      <div className="services-grid">
        {HOME_SERVICES.filter(([k]) => enabled?.[k] !== false).map(([k, n, s]) => <ServiceTile key={k} k={k} name={n} sub={s} />)}
        <Link to="/layanan" className="service"><span className="service-icon" style={{ background: '#F1F3F5' }}>•••</span><span className="service-name">Lainnya</span></Link>
      </div>

      {(features?.commute || features?.plans) && (
        <Link to={`/langganan${features.commute ? '?tab=antar' : ''}`} className="home-sub">
          <span className="ic">🚸</span>
          <span className="grow"><b>{features.commute ? 'Antar-jemput rutin' : 'Paket hemat'}</b>
            <small className="muted">{features.commute ? 'Jadwal tetap ke sekolah/kantor, driver tetap, lebih hemat' : 'Langganan bulanan, diskon tiap perjalanan'}</small></span>
          <Icon name="chevron" size={18} />
        </Link>
      )}

      <button className="search-bar" onClick={() => nav('/search')}><Icon name="search" size={18} /><span>Cari layanan, makanan, toko…</span></button>

      <Link to={b.to} className="banner">
        <div><h3>{b.title.split('\n').map((l) => <span key={l}>{l}<br /></span>)}</h3><p>{b.sub} · kode <b>{b.code}</b></p></div>
        <span className="banner-art">{b.art}</span>
      </Link>
      <div className="dots">{BANNERS.map((_, k) => <span key={k} className={k === banner ? 'on' : ''} />)}</div>

      <div className="section-head"><h3>Rekomendasi untukmu</h3><Link to="/food">Lihat semua</Link></div>
      <div className="h-scroll">
        {(merchants.data || []).slice(0, 8).map((m) => (
          <Link key={m.id} to={`/merchant/${m.id}`} className="reco">
            <span className="reco-img">{m.image}</span>
            <b className="ellipsis">{m.name}</b>
            <small className="muted">⭐ {m.rating} · {m.distanceKm} km</small>
          </Link>
        ))}
      </div>

      <div className="section-head"><h3>Promo <BrandName /></h3><Link to="/promo">Lihat semua</Link></div>
      <div className="h-scroll">
        {(promos.data || []).map((p) => (
          <Link key={p.code} to="/promo" className="promo-mini"><b>{p.title}</b><small>Kode: {p.code}</small></Link>
        ))}
      </div>

      <PlacePicker open={pick} onClose={() => setPick(false)} onSelect={setAddress} title="Alamat kamu" near={address} />
      <BottomNav />
    </div>
  );
}
