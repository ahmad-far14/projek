import { Header } from '../components/ui.jsx';
import { ServiceTile } from './Home.jsx';
import { BottomNav } from './CustomerApp.jsx';
import { useSettings } from '../lib/theme.js';
import { Link } from 'react-router-dom';

const ALL = [
  ['ride', 'ProjekRide', 'Ojek'], ['car', 'ProjekCar', 'Mobil'], ['food', 'ProjekFood', 'Makanan'],
  ['send', 'ProjekSend', 'Kirim Barang'], ['mart', 'ProjekMart', 'Belanja'], ['box', 'ProjekBox', 'Instan'],
  ['pulsa', 'ProjekPulsa', 'Pulsa & Data'], ['tagihan', 'ProjekTagihan', 'Listrik, Air, dll'], ['tiket', 'ProjekTiket', 'Event & Hiburan'],
];

export default function Services() {
  const { services: enabled, features } = useSettings();
  return (
    <div className="page with-nav">
      <Header title="Layanan Projek" />
      <div className="services-grid three">{ALL.filter(([k]) => enabled?.[k] !== false).map(([k, n, s]) => <ServiceTile key={k} k={k} name={n} sub={s} />)}
        {(features?.commute || features?.plans) && <Link to="/langganan" className="service"><span className="service-icon" style={{ background: '#FFF1DE' }}>🚸</span><span className="service-name">Langganan</span><span className="service-sub">Antar-jemput</span></Link>}
      </div>
      <BottomNav />
    </div>
  );
}
