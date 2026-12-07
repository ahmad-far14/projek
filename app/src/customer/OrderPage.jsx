import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useSession, useLoad, useSocketEvent, useToast } from '../lib/session.jsx';
import { rupiah, statusLabel, fmtDate, SERVICE_UI } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Header, Button, Sheet, Spinner, ErrorBox, Stars, Avatar } from '../components/ui.jsx';
import MapView, { toPoints } from '../components/MapView.jsx';
import { PaymentDetail, RouteLines } from '../components/OrderBits.jsx';
import { SosButton, SosSheet, ReportSheet } from '../components/Safety.jsx';

const REASONS = ['Salah memasukkan lokasi', 'Driver terlalu jauh', 'Berubah pikiran', 'Menunggu terlalu lama'];

/** Boarding PIN: the passenger reads it to the driver, proving they're in the right vehicle. */
function PinCard({ o }) {
  if (!o.pin || !['accepted', 'arrived'].includes(o.status)) return null;
  return (
    <div className="pin-card">
      <div><b>PIN perjalanan</b><small>Sebutkan ke driver saat naik. Jangan naik jika plat/driver tidak sesuai aplikasi.</small></div>
      <span className="pin-code">{o.pin}</span>
    </div>
  );
}

function DriverCard({ o, compact }) {
  const d = o.driver;
  return (
    <div className={`driver-card ${compact ? 'compact' : ''}`}>
      <Avatar name={d.name} size={compact ? 48 : 84} />
      <div className="grow">
        <b>{d.name}</b>
        <small>⭐ {d.rating} ({d.ratingCount.toLocaleString('id-ID')})</small>
        {!compact && <p className="plate">{d.vehicleName} • <b>{d.plate}</b></p>}
        {compact && <small className="muted">{d.vehicleName} • {d.plate}</small>}
      </div>
      {compact && (
        <div className="row gap-s">
          <a className="round-btn" href={`tel:${d.phone}`} aria-label="Telepon"><Icon name="phone" size={18} /></a>
          <Link className="round-btn" to={`/order/${o.id}/chat`} aria-label="Chat"><Icon name="chat" size={18} /></Link>
        </div>
      )}
    </div>
  );
}

export default function OrderPage() {
  const { id } = useParams();
  const { api, refreshUser } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const order = useLoad(() => api.get(`/orders/${id}`), [id]);
  const [driverPos, setDriverPos] = useState(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [review, setReview] = useState('');
  const [busy, setBusy] = useState(false);
  const ackKey = `projek.ack.${id}`;
  const [ack, setAck] = useState(() => !!sessionStorage.getItem(ackKey));

  useSocketEvent('order:update', (o) => { if (o.id === Number(id)) { order.setData(o); if (['completed', 'cancelled', 'no_driver', 'incident', 'stopped'].includes(o.status)) refreshUser().catch(() => {}); } });
  useSocketEvent('driver:location', (l) => { if (l.orderId === Number(id)) setDriverPos({ lat: l.lat, lng: l.lng }); });
  useEffect(() => { const t = setInterval(() => order.reload(), 15000); return () => clearInterval(t); }, [order.reload]);

  const o = order.data;
  useEffect(() => { if (o?.driver?.lat != null && !driverPos) setDriverPos({ lat: o.driver.lat, lng: o.driver.lng }); }, [o, driverPos]);

  const cancel = async (reason) => {
    setBusy(true);
    try { order.setData(await api.post(`/orders/${id}/cancel`, { reason })); setCancelOpen(false); refreshUser().catch(() => {}); toast('Pesanan dibatalkan'); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const rate = async () => {
    setBusy(true);
    try { order.setData(await api.post(`/orders/${id}/rate`, { rating, review: review || undefined })); toast('Terima kasih atas penilaianmu!', 'success'); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const share = async () => {
    const url = o.shareToken ? `${window.location.origin}/lacak/${o.shareToken}` : '';
    const text = `Aku sedang dalam perjalanan ${o.serviceName} bersama ${o.driver?.name} (${o.driver?.plate}) menuju ${o.destination?.name}. Pantau posisiku secara langsung:`;
    try {
      if (navigator.share) await navigator.share({ title: 'Perjalanan Projek', text, url });
      else { await navigator.clipboard.writeText(`${text} ${url}`); toast('Link lacak perjalanan disalin'); }
    } catch { /* user dismissed */ }
  };

  if (order.loading && !o) return <div className="page"><Header title="Pesanan" /><Spinner /></div>;
  if (order.error) return <div className="page"><Header title="Pesanan" /><ErrorBox error={order.error} onRetry={order.reload} /></div>;

  // ---- searching ----
  if (o.status === 'searching') {
    return (
      <div className="page searching">
        <Header title="" onBack={() => nav('/')} />
        <div className="radar"><span /><span /><span /><div className="radar-core">{SERVICE_UI[o.service]?.icon}</div></div>
        <h2>Mencari driver…</h2>
        <p className="muted center">Mohon tunggu sebentar, kami sedang mencarikan driver terdekat untukmu.</p>
        <div className="card"><RouteLines pickup={o.pickup} destination={o.destination} /><div className="kv total"><span>Total</span><span>{rupiah(o.total)}</span></div></div>
        <div className="sticky-cta"><Button variant="ghost" className="block" onClick={() => setCancelOpen(true)}>Batalkan</Button></div>
        <CancelSheet open={cancelOpen} onClose={() => setCancelOpen(false)} onCancel={cancel} busy={busy} />
      </div>
    );
  }

  // ---- driver found (first time) ----
  if (o.status === 'accepted' && !ack) {
    return (
      <div className="page found">
        <div className="found-head"><span className="big-check"><Icon name="check" size={36} stroke={3} /></span><h2>Driver ditemukan!</h2></div>
        <div className="found-body">
          <DriverCard o={o} />
          <PinCard o={o} />
          <div className="row gap">
            <Link className="btn btn-soft grow" to={`/order/${o.id}/chat`}><Icon name="chat" size={18} /> Chat</Link>
            <a className="btn btn-soft grow" href={`tel:${o.driver.phone}`}><Icon name="phone" size={18} /> Telepon</a>
          </div>
        </div>
        <div className="sticky-cta"><Button className="block" onClick={() => { sessionStorage.setItem(ackKey, '1'); setAck(true); }}>OK</Button></div>
      </div>
    );
  }

  // ---- in progress ----
  if (['accepted', 'arrived', 'on_trip'].includes(o.status)) {
    const target = o.status === 'on_trip' ? o.destination : o.pickup;
    const markers = [
      { id: 'p', ...o.pickup, icon: o.kind === 'merchant' ? 'merchant' : 'pickup' },
      { id: 'd', ...o.destination, icon: 'dest' },
      driverPos && { id: 'v', ...driverPos, icon: o.driver.vehicleType },
    ].filter(Boolean);
    return (
      <div className="page tracking">
        <Header title={o.kind === 'transport' ? 'Perjalanan berlangsung' : 'Pesanan berlangsung'} onBack={() => nav('/')} />
        <div className="map-holder">
        <SosButton orderId={o.id} />
        <MapView height={340} markers={markers}
          route={o.status === 'on_trip' && toPoints(o.meta.route) ? toPoints(o.meta.route) : driverPos ? [driverPos, target] : toPoints(o.meta.route) || [o.pickup, o.destination]}
          fit={[driverPos, target].filter(Boolean)} fitKey={`${o.status}-${!!driverPos}`} />
        </div>
        <div className="track-panel">
          <div className="status-pill">{statusLabel(o)}</div>
          <DriverCard o={o} compact />
          <PinCard o={o} />
          <div className="track-info">
            <b>{o.status === 'on_trip' ? `Menuju ${o.kind === 'transport' ? 'tujuan' : 'alamatmu'}` : `Menuju ${o.kind === 'merchant' ? o.merchant?.name : 'titik jemput'}`}</b>
            <small className="muted">± {o.etaMin} menit • {o.distanceKm} km • {rupiah(o.total)} ({o.paymentMethod === 'wallet' ? 'ProjekPay' : 'Tunai'})</small>
          </div>
          <RouteLines pickup={o.pickup} destination={o.destination} pickupLabel={o.kind === 'merchant' ? 'Ambil di' : 'Jemput'} destLabel="Tujuan" />
          {o.items.length > 0 && <div className="card small">{o.items.map((i, k) => <div key={k} className="kv"><span>{i.qty}× {i.name}</span><span>{rupiah(i.price * i.qty)}</span></div>)}</div>}
          <div className="row actions">
            <button onClick={share}><Icon name="share" /><span>Bagikan Perjalanan</span></button>
            <button onClick={() => setHelpOpen(true)}><Icon name="help" /><span>Bantuan</span></button>
          </div>
        </div>
        <Sheet open={helpOpen} onClose={() => setHelpOpen(false)} title="Bantuan">
          <p className="muted">Kode pesanan: <b>{o.code}</b></p>
          <a className="btn btn-soft block" href={`tel:${o.driver.phone}`}><Icon name="phone" size={18} /> Hubungi driver</a>
          <Button variant="danger" className="block mt" onClick={() => { setHelpOpen(false); setSosOpen(true); }}><Icon name="shield" size={18} /> Darurat / SOS</Button>
          <Button variant="soft" className="block mt" onClick={() => { setHelpOpen(false); setReportOpen(true); }}>Laporkan masalah</Button>
          {o.status !== 'on_trip' && <Button variant="danger" className="block mt" onClick={() => { setHelpOpen(false); setCancelOpen(true); }}>Batalkan pesanan</Button>}
        </Sheet>
        <CancelSheet open={cancelOpen} onClose={() => setCancelOpen(false)} onCancel={cancel} busy={busy} />
        <SosSheet open={sosOpen} onClose={() => setSosOpen(false)} orderId={o.id} />
        <ReportSheet open={reportOpen} onClose={() => setReportOpen(false)} order={o} />
      </div>
    );
  }

  // ---- frozen after an accident / emergency ----
  if (o.status === 'incident') {
    return (
      <div className="page done">
        <Header title="" onBack={() => nav('/')} />
        <div className="empty-icon">🛡️</div>
        <h2>Perjalanan dihentikan</h2>
        <p className="muted center">Terjadi insiden pada perjalanan ini. Tim keamanan Projek sedang menangani dan akan menghubungimu.</p>
        {o.paymentMethod === 'wallet' && <p className="center green">Dana {rupiah(o.total)} sudah dikembalikan ke ProjekPay.</p>}
        <div className="dial-grid"><a href="tel:112"><b>112</b><small>Darurat</small></a><a href="tel:118"><b>118/119</b><small>Ambulans</small></a></div>
        {o.driver && <div className="card"><DriverCard o={o} compact /></div>}
        <div className="card small"><RouteLines pickup={o.pickup} destination={o.destination} /></div>
        <div className="sticky-cta row gap">
          <Link className="btn btn-soft grow" to="/laporan">Laporan saya</Link>
          <Button variant="danger" className="grow" onClick={() => setSosOpen(true)}><Icon name="shield" size={18} /> SOS</Button>
        </div>
        <SosSheet open={sosOpen} onClose={() => setSosOpen(false)} orderId={o.id} />
      </div>
    );
  }

  // ---- completed ----
  if (o.status === 'completed') {
    return (
      <div className="page done">
        <Header title="" onBack={() => nav('/')} />
        <span className="big-check lg"><Icon name="check" size={44} stroke={3} /></span>
        <h2>{o.kind === 'transport' ? 'Perjalanan Selesai' : o.kind === 'digital' ? 'Pembayaran Berhasil' : 'Pesanan Selesai'}</h2>
        <p className="muted center">Terima kasih telah menggunakan Projek!</p>
        {o.kind === 'digital' && <DigitalReceipt o={o} />}
        <PaymentDetail o={o} />
        {o.driver && (o.rating ? (
          <div className="card center"><p>Penilaianmu untuk {o.driver.name}</p><Stars value={o.rating} />{o.review && <p className="muted">“{o.review}”</p>}</div>
        ) : (
          <div className="card center">
            <p><b>Beri rating untuk driver</b></p>
            <Stars value={rating} onChange={setRating} size={38} />
            {rating > 0 && <textarea placeholder="Tulis ulasan (opsional)" value={review} onChange={(e) => setReview(e.target.value)} maxLength={300} />}
            {rating > 0 && <Button className="block mt" loading={busy} onClick={rate}>Kirim Penilaian</Button>}
          </div>
        ))}
        <p className="muted small center">{o.code} • {fmtDate(o.completedAt || o.createdAt)}</p>
        {o.driver && <p className="center"><button className="link" onClick={() => setReportOpen(true)}>Ada masalah dengan perjalanan ini? Laporkan</button></p>}
        <ReportSheet open={reportOpen} onClose={() => setReportOpen(false)} order={o} />
        <div className="sticky-cta"><Button className="block" onClick={() => nav('/')}>Selesai</Button></div>
      </div>
    );
  }

  // ---- cancelled / no driver ----
  return (
    <div className="page done">
      <Header title="" onBack={() => nav('/')} />
      <div className="empty-icon">{o.status === 'no_driver' ? '😔' : '🚫'}</div>
      <h2>{statusLabel(o)}</h2>
      <p className="muted center">{o.cancelReason}</p>
      {o.status === 'stopped' && <p className="center small">Driver menghentikan perjalanan dan melaporkannya ke tim kami. Jika menurutmu tidak adil, <button className="link" onClick={() => setReportOpen(true)}>laporkan di sini</button>.</p>}
      {o.status === 'stopped' && <ReportSheet open={reportOpen} onClose={() => setReportOpen(false)} order={o} />}
      {o.paymentMethod === 'wallet' && <p className="center green">Dana {rupiah(o.total)} sudah dikembalikan ke ProjekPay.</p>}
      <div className="card"><RouteLines pickup={o.pickup} destination={o.destination} /></div>
      <div className="sticky-cta"><Button className="block" onClick={() => nav(SERVICE_UI[o.service]?.to || '/')}>Pesan lagi</Button></div>
    </div>
  );
}

function CancelSheet({ open, onClose, onCancel, busy }) {
  const [reason, setReason] = useState(REASONS[0]);
  return (
    <Sheet open={open} onClose={onClose} title="Batalkan pesanan?">
      <p className="muted">Pilih alasan pembatalan:</p>
      {REASONS.map((r) => (
        <label key={r} className="radio-row"><input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} /> {r}</label>
      ))}
      <div className="row gap mt">
        <Button variant="ghost" className="grow" onClick={onClose}>Tidak jadi</Button>
        <Button variant="danger" className="grow" loading={busy} onClick={() => onCancel(reason)}>Ya, batalkan</Button>
      </div>
    </Sheet>
  );
}

export function DigitalReceipt({ o }) {
  const m = o.meta || {};
  const rows = {
    pulsa: [['Nomor', m.phone], ['Operator', m.operator], ['Produk', m.product], ['Serial Number', m.serialNumber]],
    tagihan: [['Layanan', m.typeName], ['No. Pelanggan', m.number], ['Nama', m.customerName], ['Periode', m.period], ['No. Referensi', m.ref]],
    tiket: [['Event', m.event], ['Lokasi', m.venue], ['Tanggal', m.date], ['Kode Tiket', (m.ticketCodes || []).join(', ')]],
  }[o.service] || [];
  return <div className="card">{rows.map(([k, v]) => <div key={k} className="kv"><span className="muted">{k}</span><b className="right">{v}</b></div>)}</div>;
}
