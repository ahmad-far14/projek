import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { SessionProvider, useSession, useSocketEvent, useToast, useLoad } from '../lib/session.jsx';
import { rupiah, statusLabel, fmtDate, SERVICE_UI } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Button, Field, Logo, BrandName, ErrorBox, Header, Spinner, Empty, Avatar, Sheet, Stars } from '../components/ui.jsx';
import { SafetyCheckHost, SosButton, EmergencyContactSheet, ReportSheet, IncidentList, IncidentPage, PhotoInput, resizeImage } from '../components/Safety.jsx';
import MapView, { toPoints } from '../components/MapView.jsx';
import Chat from '../components/Chat.jsx';
import { RouteLines } from '../components/OrderBits.jsx';
import Pay, { WalletHistory } from '../customer/Pay.jsx';
import { ForgotPassword } from '../customer/Auth.jsx';
import { useOtp, OtpField } from '../components/Otp.jsx';
import DriverLangganan, { timeLeft } from './DriverLangganan.jsx';
import DriverPayout from './DriverPayout.jsx';
import DemoLogin from '../components/DemoLogin.jsx';
import PushPrompt from '../components/PushPrompt.jsx';

export default function DriverApp() {
  return (
    <SessionProvider ns="driver">
      <div className="app driver-app">
        <Routes>
          <Route path="login" element={<DriverAuth />} />
          <Route path="lupa-sandi" element={<ForgotPassword backTo="/driver/login" />} />
          <Route path="" element={<Guard><DriverHome /></Guard>} />
          <Route path="order/:id/chat" element={<Guard><Chat /></Guard>} />
          <Route path="riwayat" element={<Guard><DriverHistory /></Guard>} />
          <Route path="dompet" element={<Guard><Pay withNav={false} /></Guard>} />
          <Route path="tarik" element={<Guard><DriverPayout /></Guard>} />
          <Route path="langganan" element={<Guard><DriverLangganan /></Guard>} />
          <Route path="dokumen" element={<Guard><Documents /></Guard>} />
          <Route path="laporan" element={<Guard><IncidentList /></Guard>} />
          <Route path="laporan/:id" element={<Guard><IncidentPage /></Guard>} />
          <Route path="*" element={<Navigate to="/driver" replace />} />
        </Routes>
        <SafetyCheckHost />
      </div>
    </SessionProvider>
  );
}

function Guard({ children }) {
  const { token, ready } = useSession();
  if (!token) return <Navigate to="/driver/login" replace />;
  if (!ready) return <Spinner />;
  return children;
}

function DriverAuth() {
  const { api, login } = useSession();
  const nav = useNavigate();
  const [mode, setMode] = useState('login');
  const otp = useOtp(api);
  const [f, setF] = useState({ name: '', phone: '', password: '', vehicleType: 'bike', vehicleName: '', plate: '', otp: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (mode === 'register' && !otp.sent) { await otp.send(f.phone, 'register'); return; }
      const r = mode === 'login'
        ? await api.post('/auth/login', { phone: f.phone, password: f.password, role: 'driver' })
        : await api.post('/auth/register-driver', f);
      login(r.token, r.user);
      nav('/driver', { replace: true });
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="auth-page driver">
      <div className="auth-hero"><Logo size={64} /><h1><BrandName suffix=" Driver" /></h1><p>{mode === 'login' ? 'Masuk untuk mulai narik' : 'Gabung jadi mitra driver'}</p></div>
      <form className="auth-form" onSubmit={submit}>
        <div className="tabs"><button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => { setMode('login'); otp.reset(); }}>Masuk</button><button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>Daftar</button></div>
        <ErrorBox error={err} />
        {mode === 'register' && otp.sent ? (
          <>
            <OtpField otp={otp} phone={f.phone} value={f.otp} onChange={(v) => setF({ ...f, otp: v })} onResend={() => otp.send(f.phone, 'register').catch(setErr)} />
            <Button className="block" loading={busy} disabled={f.otp.length !== 6}>Verifikasi & Daftar</Button>
            <p className="center small"><button type="button" className="link" onClick={() => { otp.reset(); setF({ ...f, otp: '' }); }}>Ubah data</button></p>
          </>
        ) : <>
        {mode === 'register' && <Field label="Nama lengkap"><input value={f.name} onChange={set('name')} required /></Field>}
        <Field label="Nomor HP"><input inputMode="tel" placeholder="08xxxxxxxxxx" value={f.phone} onChange={set('phone')} required /></Field>
        <Field label="Kata sandi"><input type="password" value={f.password} onChange={set('password')} required minLength={mode === 'register' ? 6 : 1} /></Field>
        {mode === 'register' && (
          <>
            <Field label="Jenis kendaraan">
              <select value={f.vehicleType} onChange={set('vehicleType')}><option value="bike">Motor (ProjekRide, Food, Send, Mart)</option><option value="car">Mobil (ProjekCar, Box)</option></select>
            </Field>
            <Field label="Merek & tipe kendaraan"><input placeholder="cth. Yamaha NMAX" value={f.vehicleName} onChange={set('vehicleName')} required /></Field>
            <Field label="Plat nomor"><input placeholder="B 1234 XYZ" value={f.plate} onChange={set('plate')} required /></Field>
          </>
        )}
        {mode === 'login' && <p className="right small"><Link to="/driver/lupa-sandi">Lupa kata sandi?</Link></p>}
        <Button className="block" loading={busy}>{mode === 'login' ? 'Masuk' : 'Kirim Kode Verifikasi'}</Button>
        </>}
        <p className="center small muted"><a href="/">Ke aplikasi pelanggan</a></p>
        {mode === 'login' && <DemoLogin />}
      </form>
    </div>
  );
}

const NEXT = {
  accepted: { status: 'arrived', label: { transport: 'Saya sudah sampai di titik jemput', merchant: 'Saya sudah sampai di merchant', delivery: 'Saya sudah sampai di lokasi ambil' } },
  arrived: { status: 'on_trip', label: { transport: 'Penumpang naik – Mulai perjalanan', merchant: 'Pesanan sudah diambil – Antar', delivery: 'Paket sudah diambil – Antar' } },
  on_trip: { status: 'completed', label: { transport: 'Sampai tujuan – Selesaikan', merchant: 'Pesanan diterima – Selesaikan', delivery: 'Paket diterima – Selesaikan' } },
};

function DriverHome() {
  const { api, socket, user, setUser, logout } = useSession();
  const toast = useToast();
  const [state, setState] = useState(null);
  const [err, setErr] = useState(null);
  const [offer, setOffer] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [gpsMode, setGpsMode] = useState(() => localStorage.getItem('projek.driver.gps') || 'sim');
  const [pos, setPos] = useState(null);
  const [simRunning, setSimRunning] = useState(false);
  const [menu, setMenu] = useState(false);
  const [ecOpen, setEcOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [stopOpen, setStopOpen] = useState(false);
  const [stopF, setStopF] = useState({ reason: '', blockOther: true });
  const [rateFor, setRateFor] = useState(null);
  const [stars, setStars] = useState(0);
  const simTimer = useRef(null);
  const lastSent = useRef(0);

  const load = useCallback(async () => {
    try {
      const s = await api.get('/driver/state');
      setState(s); setUser(s.user); setOffer(s.offer); setErr(null);
      setPos((p) => p || (s.user.driver.lat != null ? { lat: s.user.driver.lat, lng: s.user.driver.lng } : { lat: -6.2, lng: 106.8456 }));
    } catch (e) { setErr(e); }
  }, [api, setUser]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);

  // --- location ---
  const sendPos = useCallback((p, force) => {
    if (!socket || !p) return;
    if (!force && Date.now() - lastSent.current < 2000) return;
    lastSent.current = Date.now();
    socket.emit('driver:location', p);
  }, [socket]);

  useEffect(() => {
    localStorage.setItem('projek.driver.gps', gpsMode);
    if (gpsMode !== 'gps') return;
    if (!navigator.geolocation) { toast('GPS tidak tersedia, pakai mode simulasi', 'error'); setGpsMode('sim'); return; }
    const id = navigator.geolocation.watchPosition(
      (g) => { const p = { lat: g.coords.latitude, lng: g.coords.longitude }; setPos(p); sendPos(p); },
      () => { toast('Izin lokasi ditolak. Beralih ke mode simulasi.', 'error'); setGpsMode('sim'); },
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [gpsMode, sendPos, toast]);

  // keep server fresh with current position (also after reconnect)
  useEffect(() => { if (pos && socket) { const t = setInterval(() => sendPos(pos, true), 10000); return () => clearInterval(t); } }, [pos, socket, sendPos]);

  // --- realtime ---
  useSocketEvent('order:offer', (d) => { setOffer(d); try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ } });
  useSocketEvent('order:offer_cancelled', (d) => setOffer((o) => (o?.order.id === d.orderId ? null : o)));
  useSocketEvent('order:update', (o) => setState((s) => {
    if (!s) return s;
    if (s.activeOrder?.id === o.id) {
      if (['accepted', 'arrived', 'on_trip'].includes(o.status) && o.driver?.id === user?.id) return { ...s, activeOrder: o };
      if (o.status === 'incident') toast('Perjalanan dibekukan karena insiden. Tim Projek akan menghubungimu.', 'error');
      load();
      return { ...s, activeOrder: null };
    }
    return s;
  }));
  useSocketEvent('order:cancelled', (d) => { toast(d.reason || 'Pesanan dibatalkan', 'error'); load(); });
  useSocketEvent('connect', () => load());
  useSocketEvent('incident:status', () => load());

  const d = state?.user?.driver;
  const active = state?.activeOrder;
  const online = d?.status !== 'offline';

  const toggleOnline = async () => {
    setBusy(true);
    try {
      const r = await api.post('/driver/online', { online: !online, ...(pos || {}) });
      setUser(r.user); setState((s) => ({ ...s, user: r.user }));
      toast(!online ? 'Kamu online. Siap terima order!' : 'Kamu offline');
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const respond = async (accept) => {
    const id = offer.order.id;
    setBusy(true);
    try {
      if (accept) { const o = await api.post(`/driver/offers/${id}/accept`); setState((s) => ({ ...s, activeOrder: o })); }
      else await api.post(`/driver/offers/${id}/reject`);
    } catch (e) { toast(e.message, 'error'); } finally { setOffer(null); setBusy(false); load(); }
  };

  const advance = async (withPin) => {
    const step = NEXT[active.status];
    if (step.status === 'on_trip' && active.hasPin && withPin === undefined) { setPin(''); setPinOpen(true); return; }
    setBusy(true);
    try {
      sendPos(pos, true);
      const o = await api.post(`/driver/orders/${active.id}/status`, { status: step.status, pin: withPin });
      setPinOpen(false);
      if (o.status === 'completed') {
        toast(o.paymentMethod === 'cash' ? `Selesai! Terima tunai ${rupiah(o.total)} dari pelanggan.` : `Selesai! +${rupiah(o.driverEarning)} masuk ke dompet.`, 'success');
        setStars(0); setRateFor(o);
        load();
      } else setState((s) => ({ ...s, activeOrder: o }));
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const stopTrip = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      await api.post(`/driver/orders/${active.id}/stop`, stopF);
      setStopOpen(false); setStopF({ reason: '', blockOther: true });
      toast('Perjalanan dihentikan & dilaporkan. Tim kami akan meninjau.', 'success');
      load();
    } catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };

  const ratePassenger = async () => {
    setBusy(true);
    try { await api.post(`/driver/orders/${rateFor.id}/rate-customer`, { rating: stars }); toast('Terima kasih!'); setRateFor(null); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const cancelActive = async () => {
    if (!window.confirm('Batalkan pesanan ini? Pesanan akan dialihkan ke driver lain.')) return;
    try { await api.post(`/driver/orders/${active.id}/cancel`); toast('Pesanan dilepas'); load(); } catch (e) { toast(e.message, 'error'); }
  };

  // --- movement simulator (for demo / testing without real GPS) ---
  const simulateTo = (target, route) => {
    clearInterval(simTimer.current);
    // follow the planned road route when there is one, otherwise a straight line
    const path = [pos, ...(route || []), target];
    const steps = Math.max(12, Math.min(30, path.length));
    const pts = [];
    for (let k = 1; k <= steps; k++) {
      const f = (k / steps) * (path.length - 1);
      const i = Math.min(path.length - 2, Math.floor(f));
      const t = f - i;
      pts.push({ lat: path[i].lat + (path[i + 1].lat - path[i].lat) * t, lng: path[i].lng + (path[i + 1].lng - path[i].lng) * t });
    }
    let i = 0;
    setSimRunning(true);
    simTimer.current = setInterval(() => {
      const p = pts[i++];
      setPos(p); sendPos(p, true);
      if (i >= pts.length) { clearInterval(simTimer.current); setSimRunning(false); }
    }, 800);
  };
  useEffect(() => () => clearInterval(simTimer.current), []);

  const onMapClick = (p) => { if (gpsMode === 'sim' && !simRunning) { setPos(p); sendPos(p, true); } };

  if (err) return <div className="page"><ErrorBox error={err} onRetry={load} /></div>;
  if (!state) return <Spinner />;

  const target = active ? (active.status === 'on_trip' ? active.destination : active.pickup) : null;
  const markers = [
    pos && { id: 'me', ...pos, icon: d.vehicleType },
    active && { id: 'p', ...active.pickup, icon: active.kind === 'merchant' ? 'merchant' : 'pickup' },
    active && { id: 'd', ...active.destination, icon: 'dest' },
  ].filter(Boolean);
  const left = offer ? Math.max(0, Math.ceil((offer.expiresAt - now) / 1000)) : 0;

  return (
    <div className="page driver-home">
      <div className="driver-top">
        <button className="icon-btn white" onClick={() => setMenu(true)} aria-label="Menu"><Avatar name={user?.name} size={36} /></button>
        <div className="grow"><b>{user?.name}</b><small>{d.vehicleName} • {d.plate} • ⭐ {d.rating}</small></div>
        <button className={`online-toggle ${online ? 'on' : ''}`} onClick={toggleOnline} disabled={busy || d.status === 'busy' || !d.approved}>
          <Icon name="power" size={16} /> {d.status === 'busy' ? 'Sibuk' : online ? 'Online' : 'Offline'}
        </button>
      </div>

      {!d.approved && <Link to="/driver/dokumen" className="banner-warn">Akun kamu sedang diverifikasi admin. {state.documents?.every((x) => x.uploaded) ? 'Dokumen lengkap, tunggu persetujuan.' : 'Unggah KTP, SIM, STNK & foto diri di sini →'}</Link>}
      {state.openIncident && <Link to={`/driver/laporan/${state.openIncident.id}`} className="banner-warn red">🛡️ Akun ditahan sementara: {state.openIncident.typeLabel} ({state.openIncident.orderCode}). Lengkapi laporan di sini.</Link>}

      <div className="map-holder">
      {active && <SosButton orderId={active.id} />}
      <MapView height={active ? 300 : 380} markers={markers} onClick={onMapClick}
        route={active ? (active.status === 'on_trip' && toPoints(active.meta.route)) || (pos ? [pos, target] : null) : null}
        fit={active ? [pos, target].filter(Boolean) : pos ? [pos] : []} fitKey={active ? `${active.id}-${active.status}` : `idle-${!!pos}`} />
      </div>

      <div className="gps-bar">
        <span className={`gps-dot ${gpsMode}`} />
        <span className="grow small">{gpsMode === 'gps' ? 'GPS perangkat aktif' : 'Mode simulasi: ketuk peta untuk pindah posisi'}</span>
        <button className="link small" onClick={() => setGpsMode(gpsMode === 'gps' ? 'sim' : 'gps')}>{gpsMode === 'gps' ? 'Pakai simulasi' : 'Pakai GPS'}</button>
      </div>

      {!active && (
        <div className="driver-panel">
          <div className="stats">
            <div><small>Pendapatan hari ini</small><b>{rupiah(state.summary.todayNet)}</b></div>
            <div><small>Order selesai</small><b>{state.summary.todayTrips}</b></div>
            <div><small>Dompet</small><b className={user.balance < 0 ? 'red' : ''}>{rupiah(user.balance)}</b></div>
          </div>
          <PushPrompt text="Order baru tetap berbunyi walau aplikasi tertutup atau layar mati." />
          {state.subscription ? (
            <Link to="/driver/langganan" className="home-sub small">🎫 <b>{state.subscription.name}</b> • komisi {state.subscription.commissionPct}% • {timeLeft(state.subscription.endsAt)}</Link>
          ) : state.subscriptionAvailable && (
            <Link to="/driver/langganan" className="home-sub small">🎫 Langganan driver: bayar iuran, komisi 0%. Lihat paket →</Link>
          )}
          <div className="idle-msg">
            {online ? <><span className="pulse-dot" /> Menunggu order masuk…</> : 'Kamu sedang offline. Tekan tombol Online untuk mulai menerima order.'}
          </div>
          <div className="row gap">
            <Link to="/driver/riwayat" className="btn btn-soft grow"><Icon name="history" size={18} /> Riwayat</Link>
            <Link to="/driver/dompet?tab=riwayat" className="btn btn-soft grow"><Icon name="wallet" size={18} /> Dompet</Link>
            <Link to="/driver/tarik" className="btn btn-soft grow"><Icon name="send" size={18} /> Tarik</Link>
          </div>
        </div>
      )}

      {active && (
        <div className="driver-panel">
          <div className="status-pill">{SERVICE_UI[active.service]?.icon} {active.serviceName} • {statusLabel(active)}</div>
          {active.meta?.commute && <p className="tag orange">🚸 Antar-jemput rutin ({active.meta.commute.leg === 'go' ? 'berangkat' : 'pulang'}) • jemput jam {new Date(active.meta.commute.scheduledAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}. Sudah dibayar, jangan tagih tunai.</p>}
          <div className="driver-card compact">
            <Avatar name={active.customer.name} size={44} />
            <div className="grow"><b>{active.customer.name}</b><small className="muted">{active.code}{active.customer.rating ? ` • ⭐ ${active.customer.rating}` : ''}</small></div>
            <a className="round-btn" href={`tel:${active.customer.phone}`} aria-label="Telepon"><Icon name="phone" size={18} /></a>
            <Link className="round-btn" to={`/driver/order/${active.id}/chat`} aria-label="Chat"><Icon name="chat" size={18} /></Link>
          </div>
          <RouteLines pickup={active.pickup} destination={active.destination} pickupLabel={active.kind === 'merchant' ? 'Ambil di merchant' : 'Jemput'} destLabel="Antar ke" />
          {active.kind === 'delivery' && <p className="small">📦 {active.meta.packageDesc} • Penerima: <b>{active.meta.recipientName}</b> (<a href={`tel:${active.meta.recipientPhone}`}>{active.meta.recipientPhone}</a>)</p>}
          {active.items.length > 0 && <div className="card small">{active.items.map((i, k) => <div key={k} className="kv"><span>{i.qty}× {i.name}{i.note ? ` (${i.note})` : ''}</span><span>{rupiah(i.price * i.qty)}</span></div>)}</div>}
          {active.notes && <p className="small">📝 {active.notes}</p>}
          <div className="kv"><span>{active.paymentMethod === 'cash' ? 'Tagih TUNAI ke pelanggan' : 'Dibayar ProjekPay'}</span><b>{rupiah(active.total)}</b></div>
          <div className="kv small muted"><span>Pendapatanmu</span><span>{rupiah(active.driverEarning)}</span></div>
          {gpsMode === 'sim' && <Button variant="soft" className="block" disabled={simRunning} onClick={() => simulateTo(target, active.status === 'on_trip' ? toPoints(active.meta.route) : null)}><Icon name="play" size={16} /> {simRunning ? 'Sedang berjalan…' : `Simulasi jalan ke ${active.status === 'on_trip' ? 'tujuan' : 'titik jemput'}`}</Button>}
          <Button className="block mt" loading={busy} onClick={() => advance()}>{NEXT[active.status].label[active.kind]}</Button>
          {active.status !== 'on_trip' && <button className="link danger center block mt" onClick={cancelActive}>Lepas pesanan</button>}
          {active.kind === 'transport' && <button className="link danger center block mt" onClick={() => setStopOpen(true)}>Penumpang bermasalah? Hentikan perjalanan</button>}
        </div>
      )}

      {offer && left > 0 && (
        <div className="offer-backdrop">
          <div className="offer">
            <div className="offer-head"><span>{SERVICE_UI[offer.order.service]?.icon} Order baru • {offer.order.serviceName}</span><span className="countdown">{left}s</span></div>
            <div className="offer-price">{rupiah(offer.order.driverEarning)}<small>pendapatanmu</small></div>
            {offer.order.subBonus > 0 && <p className="tag green">🎫 Termasuk +{rupiah(offer.order.subBonus)} dari langganan (komisi lebih rendah)</p>}
            {offer.order.meta?.commute && <p className="tag orange">🚸 Antar-jemput rutin • jemput jam {new Date(offer.order.meta.commute.scheduledAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}{offer.order.meta.preferredDriverId === user?.id ? ' • kamu driver tetapnya' : ''}</p>}
            <p className="small">Penumpang: <b>{offer.order.customer?.name}</b> {offer.order.customer?.rating ? `• ⭐ ${offer.order.customer.rating}` : '• pengguna baru'}</p>
            <p className="small muted">{offer.distanceToPickupKm} km ke titik jemput • perjalanan {offer.order.distanceKm} km • {offer.order.paymentMethod === 'cash' ? 'TUNAI' : 'ProjekPay'}</p>
            <RouteLines pickup={offer.order.pickup} destination={offer.order.destination} />
            <div className="row gap">
              <Button variant="ghost" className="grow" disabled={busy} onClick={() => respond(false)}>Tolak</Button>
              <Button className="grow" loading={busy} onClick={() => respond(true)}>Terima</Button>
            </div>
            <div className="offer-bar" style={{ width: `${(left / ((offer.timeoutMs || 20000) / 1000)) * 100}%` }} />
          </div>
        </div>
      )}

      <Sheet open={pinOpen} onClose={() => setPinOpen(false)} title="Masukkan PIN penumpang">
        <form onSubmit={(e) => { e.preventDefault(); advance(pin); }}>
          <p className="muted small">Minta penumpang menyebutkan 4 digit PIN dari aplikasinya. Ini memastikan kamu membawa penumpang yang benar.</p>
          <input className="otp-input" inputMode="numeric" autoFocus maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="••••" />
          <Button className="block mt" loading={busy} disabled={pin.length !== 4}>Mulai perjalanan</Button>
        </form>
      </Sheet>

      <Sheet open={stopOpen} onClose={() => setStopOpen(false)} title="Hentikan perjalanan">
        <form onSubmit={stopTrip}>
          <p className="muted small">Gunakan hanya jika penumpang membahayakan atau melanggar aturan (mabuk, mengancam, kekerasan, minta melanggar lalu lintas). Dana penumpang dikembalikan dan laporanmu ditinjau tim Projek. Jika kamu dalam bahaya, tekan SOS.</p>
          <Field label="Apa yang terjadi?"><textarea value={stopF.reason} onChange={(e) => setStopF({ ...stopF, reason: e.target.value })} required minLength={5} maxLength={500} rows={3} /></Field>
          <label className="check-row"><input type="checkbox" checked={stopF.blockOther} onChange={(e) => setStopF({ ...stopF, blockOther: e.target.checked })} /> Jangan pertemukan saya dengan penumpang ini lagi</label>
          <Button variant="danger" className="block mt" loading={busy}>Hentikan & laporkan</Button>
        </form>
      </Sheet>

      <Sheet open={!!rateFor} onClose={() => setRateFor(null)} title="Nilai penumpang">
        <div className="center">
          <p>Bagaimana penumpang <b>{rateFor?.customer?.name}</b>?</p>
          <Stars value={stars} onChange={setStars} size={36} />
          <Button className="block mt" loading={busy} disabled={!stars} onClick={ratePassenger}>Kirim</Button>
        </div>
      </Sheet>

      <Sheet open={menu} onClose={() => setMenu(false)} title="Akun Driver">
        <p><b>{user?.name}</b><br /><span className="muted">{user?.phone}</span></p>
        <p className="small">{d.vehicleName} • {d.plate} • {d.trips} trip • ⭐ {d.rating} ({d.ratingCount})</p>
        <Link className="btn btn-soft block" to="/driver/dompet?tab=topup">Top up dompet</Link>
        <Link className="btn btn-soft block mt" to="/driver/tarik">Tarik saldo ke rekening</Link>
        <Link className="btn btn-soft block mt" to="/driver/langganan">Langganan driver {state.subscription && <span className="tag green">Aktif</span>}</Link>
        <Link className="btn btn-soft block mt" to="/driver/dokumen">Dokumen kendaraan & identitas</Link>
        <Button variant="soft" className="block mt" onClick={() => { setMenu(false); setEcOpen(true); }}>Kontak darurat {!user?.emergencyContact && <span className="tag red">Belum diisi</span>}</Button>
        <Link className="btn btn-soft block mt" to="/driver/laporan">Laporan keamanan</Link>
        <Button variant="danger" className="block mt" disabled={d.status === 'busy'} onClick={async () => { if (online) await api.post('/driver/online', { online: false }).catch(() => {}); logout(); }}>Keluar</Button>
      </Sheet>

      <EmergencyContactSheet open={ecOpen} onClose={() => setEcOpen(false)} onSaved={load} />
    </div>
  );
}

const DOC_LABEL = { ktp: 'KTP', sim: 'SIM', stnk: 'STNK kendaraan', selfie: 'Foto diri (selfie)' };

function Documents() {
  const { api, user } = useSession();
  const toast = useToast();
  const docs = useLoad(() => api.get('/driver/documents'), []);
  const [busy, setBusy] = useState(null);
  const approved = user?.driver?.approved;
  const upload = async (type, file) => {
    setBusy(type);
    try { docs.setData(await api.post('/driver/documents', { type, image: await resizeImage(file, 1600) })); toast('Dokumen diunggah', 'success'); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(null); }
  };
  return (
    <div className="page">
      <Header title="Dokumen" />
      <p className="muted small">Dokumen dipakai untuk verifikasi identitas demi keamanan penumpang. Hanya admin Projek yang bisa melihatnya.</p>
      {docs.loading && !docs.data ? <Spinner /> : <ErrorBox error={docs.error} onRetry={docs.reload} />}
      {docs.data?.map((d) => (
        <div key={d.type} className="doc-row">
          {d.url ? <img src={d.url} alt={DOC_LABEL[d.type]} /> : <span className="doc-empty"><Icon name="file" /></span>}
          <span className="grow"><b>{DOC_LABEL[d.type]}</b><small className={d.uploaded ? 'green' : 'muted'}>{d.uploaded ? `Terunggah ${fmtDate(d.uploadedAt)}` : 'Belum diunggah'}</small></span>
          {!approved && <PhotoInput label={d.uploaded ? 'Ganti' : 'Unggah'} disabled={!!busy} onPick={(f) => upload(d.type, f)} />}
        </div>
      ))}
      {approved && <p className="small muted">Akun sudah terverifikasi. Hubungi admin untuk mengganti dokumen.</p>}
    </div>
  );
}

function DriverHistory() {
  const { api } = useSession();
  const [report, setReport] = useState(null);
  const orders = useLoad(() => api.get('/orders?scope=history'), []);
  const wallet = useLoad(() => api.get('/wallet'), []);
  const [tab, setTab] = useState('orders');
  return (
    <div className="page">
      <Header title="Riwayat" />
      <div className="tabs"><button className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>Order</button><button className={tab === 'wallet' ? 'on' : ''} onClick={() => setTab('wallet')}>Pendapatan</button></div>
      {tab === 'orders' && (orders.loading && !orders.data ? <Spinner /> : orders.data?.length ? orders.data.map((o) => (
        <div key={o.id} className="order-row">
          <span className="service-icon sm" style={{ background: SERVICE_UI[o.service]?.bg }}>{SERVICE_UI[o.service]?.icon}</span>
          <span className="grow"><b>{o.serviceName} • {o.customer?.name}</b><small className="muted ellipsis">{o.pickup?.name} → {o.destination?.name}</small><small className="muted">{fmtDate(o.createdAt)}{o.rating ? ` • ⭐ ${o.rating}` : ''}</small></span>
          <span className="right"><b>{o.status === 'completed' ? rupiah(o.driverEarning) : '-'}</b><small className={`tag ${o.status === 'completed' ? 'green' : 'red'}`}>{statusLabel(o)}</small>
            {o.status === 'completed' && <button className="link small" onClick={() => setReport(o)}>Laporkan</button>}</span>
        </div>
      )) : <Empty icon="🛵" title="Belum ada order" />)}
      <ReportSheet open={!!report} onClose={() => setReport(null)} order={report} />
      {tab === 'wallet' && (wallet.data ? <><div className="wallet-hero"><small>Saldo dompet</small><h2>{rupiah(wallet.data.balance)}</h2></div><WalletHistory txs={wallet.data.transactions} /></> : <Spinner />)}
    </div>
  );
}
