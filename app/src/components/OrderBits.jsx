import { rupiah } from '../lib/format.js';

export function PaymentDetail({ o, title = 'Detail Pembayaran' }) {
  const isTransport = o.kind === 'transport';
  const rows = [];
  if (o.kind === 'digital') o.items.forEach((it) => rows.push([`${it.name}${it.qty > 1 ? ` ×${it.qty}` : ''}`, it.price * it.qty]));
  else {
    if (o.itemsTotal) rows.push(['Harga barang', o.itemsTotal]);
    rows.push([isTransport ? 'Biaya perjalanan' : 'Ongkos kirim', o.fare]);
    rows.push(['Biaya aplikasi', o.appFee]);
    if (o.discount) {
      const label = o.subscription ? `Paket hemat (${o.subscription.name})` : o.meta?.commute ? 'Diskon antar-jemput rutin' : `Diskon Promo${o.promoCode ? ` (${o.promoCode})` : ''}`;
      rows.push([label, -o.discount]);
    }
  }
  return (
    <div className="card payment-detail">
      <h4>{title}</h4>
      {rows.map(([k, v]) => <div key={k} className="kv"><span>{k}</span><span className={v < 0 ? 'green' : ''}>{rupiah(v)}</span></div>)}
      <div className="kv total"><span>Total Pembayaran</span><span>{rupiah(o.total)}</span></div>
      <div className="kv small muted"><span>Metode</span><span>{o.meta?.commute ? `Prabayar antar-jemput (${o.meta.commute.code})` : o.paymentMethod === 'wallet' ? 'ProjekPay' : 'Tunai'}</span></div>
    </div>
  );
}

export function RouteLines({ pickup, destination, pickupLabel = 'Lokasi jemput', destLabel = 'Tujuan' }) {
  return (
    <div className="route-lines">
      {pickup && <div className="route-line"><span className="dot green" /><div><small className="muted">{pickupLabel}</small><b>{pickup.name}</b>{pickup.address && <small className="muted">{pickup.address}</small>}</div></div>}
      {destination && <div className="route-line"><span className="dot red" /><div><small className="muted">{destLabel}</small><b>{destination.name}</b>{destination.address && <small className="muted">{destination.address}</small>}</div></div>}
    </div>
  );
}
