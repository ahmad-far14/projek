import { Header } from '../components/ui.jsx';
import { ServiceTile } from './Home.jsx';
import { BottomNav } from './CustomerApp.jsx';

const ALL = [
  ['ride', 'ProjekRide', 'Ojek'], ['car', 'ProjekCar', 'Mobil'], ['food', 'ProjekFood', 'Makanan'],
  ['send', 'ProjekSend', 'Kirim Barang'], ['mart', 'ProjekMart', 'Belanja'], ['box', 'ProjekBox', 'Instan'],
  ['pulsa', 'ProjekPulsa', 'Pulsa & Data'], ['tagihan', 'ProjekTagihan', 'Listrik, Air, dll'], ['tiket', 'ProjekTiket', 'Event & Hiburan'],
];

export default function Services() {
  return (
    <div className="page with-nav">
      <Header title="Layanan Projek" />
      <div className="services-grid three">{ALL.map(([k, n, s]) => <ServiceTile key={k} k={k} name={n} sub={s} />)}</div>
      <BottomNav />
    </div>
  );
}
