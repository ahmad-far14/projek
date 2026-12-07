import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useSession, useLoad, useSocketEvent, useToast } from '../lib/session.jsx';
import { rupiah, fmtDate, SERVICE_UI } from '../lib/format.js';
import { DAY_SHORT, TRIP_LABEL, TRIP_TAG, fmtSchedule, planBenefit } from '../lib/subs.js';
import Icon from '../components/Icon.jsx';
import { Header, Button, Sheet, Field, Spinner, ErrorBox, Empty, Avatar } from '../components/ui.jsx';
import MapView, { toPoints } from '../components/MapView.jsx';
import PlacePicker from '../components/PlacePicker.jsx';
import { RouteLines } from '../components/OrderBits.jsx';
import { useAddress } from './CustomerApp.jsx';

const daysLeft = (endsAt) => Math.max(0, Math.ceil((new Date(endsAt.replace(' ', 'T') + 'Z') - Date.now()) / 86400000));
const hhmm = (ms) => new Date(ms).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const dayDate = (d) => {
  const dt = new Date(d + 'T00:00:00Z');
  return { dow: DAY_SHORT[dt.getUTCDay() || 7], day: dt.getUTCDate(), month: dt.toLocaleString('id-ID', { month: 'short', timeZone: 'UTC' }) };
};

export default function Langganan() {
  const { api, refreshUser } = useSession();
  const [params, setParams] = useSearchParams();
  const data = useLoad(() => api.get('/subscriptions'), []);
  useSocketEvent('wallet:update', () => { data.reload(); refreshUser().catch(() => {}); });
  const d = data.data;
  const tab = params.get('tab') || (d && !d.features.plans ? 'antar' : 'paket');

  return (
    <div className="page">
      <Header title="Langganan" />
      <div className="tabs">
        <button className={tab === 'paket' ? 'on' : ''} onClick={() => setParams({ tab: 'paket' }, { replace: true })}>Paket Hemat</button>
        <button className={tab === 'antar' ? 'on' : ''} onClick={() => setParams({ tab: 'antar' }, { replace: true })}>Antar-Jemput Rutin</button>
      </div>
      <ErrorBox error={data.error} onRetry={data.reload} />
      {!d ? <Spinner /> : tab === 'paket' ? <Plans d={d} reload={data.reload} /> : <Commutes d={d} />}
    </div>
  );
}

function Plans({ d, reload }) {
  const { api, user, refreshUser } = useSession();
  const toast = useToast();
  const [buy, setBuy] = useState(null);
  const [autoRenew, setAutoRenew] = useState(true);
  const [busy, setBusy] = useState(false);
  if (!d.features.plans) return <Empty icon="🎫" title="Paket hemat belum tersedia" text="Nantikan paket langganan dari kami." />;
  const active = d.mine.filter((s) => s.status === 'active');
  const activePlanIds = new Set(active.map((s) => s.planId));

  const confirm = async () => {
    setBusy(true);
    try {
      await api.post(`/subscriptions/plans/${buy.id}/buy`, { autoRenew });
      toast(`Paket ${buy.name} aktif! Diskon otomatis terpakai saat pesan.`, 'success');
      setBuy(null); reload(); refreshUser().catch(() => {});
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const toggleRenew = async (s) => {
    try { await api.patch(`/subscriptions/mine/${s.id}`, { autoRenew: !s.autoRenew }); reload(); toast(s.autoRenew ? 'Perpanjang otomatis dimatikan' : 'Perpanjang otomatis dinyalakan'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const balance = user?.balance ?? 0;

  return (
    <div className="pad grid-gap">
      {active.map((s) => (
        <div key={s.id} className="sub-card">
          <div className="row between"><b>{s.name}</b><span className="small">sisa {daysLeft(s.endsAt)} hari</span></div>
          <small>{planBenefit(s)} • {s.services.map((k) => SERVICE_UI[k]?.icon).join(' ')}</small>
          {s.quota != null && <><div className="meter"><i style={{ width: `${(s.remaining / s.quota) * 100}%` }} /></div><small>Sisa {s.remaining} dari {s.quota} perjalanan</small></>}
          <small>Berlaku s.d. {fmtDate(s.endsAt)}</small>
          <label className="switch small"><input type="checkbox" checked={s.autoRenew} onChange={() => toggleRenew(s)} /> Perpanjang otomatis ({rupiah(s.price)})</label>
        </div>
      ))}
      <p className="section-label">Pilih paket</p>
      {d.plans.length === 0 && <p className="muted">Belum ada paket yang dijual.</p>}
      {d.plans.map((p) => (
        <div key={p.id} className="plan-card">
          <div className="row between"><b>{p.name}</b><span>{p.services.map((k) => SERVICE_UI[k]?.icon).join(' ')}</span></div>
          {p.description && <small className="muted">{p.description}</small>}
          <div className="small">✅ {planBenefit(p)}</div>
          <div className="small">📅 Berlaku {p.durationDays} hari</div>
          <div className="row between">
            <span className="plan-price">{rupiah(p.price)} <small>/ {p.durationDays} hari</small></span>
            <Button className="sm" disabled={activePlanIds.has(p.id)} onClick={() => { setAutoRenew(true); setBuy(p); }}>{activePlanIds.has(p.id) ? 'Aktif' : 'Beli'}</Button>
          </div>
        </div>
      ))}
      <p className="muted small">Diskon paket dipakai otomatis saat kamu pesan layanan yang dicakup. Kalau kamu memakai kode promo, promo yang dipakai dan kuota paket tidak berkurang.</p>

      <Sheet open={!!buy} onClose={() => setBuy(null)} title="Beli paket">
        {buy && <>
          <h3>{buy.name}</h3>
          <p className="small">{planBenefit(buy)} selama {buy.durationDays} hari.</p>
          <div className="kv"><span>Harga</span><b>{rupiah(buy.price)}</b></div>
          <div className="kv small muted"><span>Bayar dengan ProjekPay</span><span>Saldo {rupiah(balance)}</span></div>
          <label className="switch mt"><input type="checkbox" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} /> Perpanjang otomatis saat berakhir</label>
          {buy.price > balance && <p className="warn">Saldo kurang {rupiah(buy.price - balance)}. <Link to="/pay?tab=topup">Top up</Link></p>}
          <Button className="block mt" loading={busy} disabled={buy.price > balance} onClick={confirm}>Bayar {rupiah(buy.price)}</Button>
        </>}
      </Sheet>
    </div>
  );
}

function Commutes({ d }) {
  if (!d.features.commute) return <Empty icon="🚸" title="Antar-jemput rutin belum tersedia" text="Fitur ini sedang dinonaktifkan." />;
  return (
    <div className="pad grid-gap">
      <div className="card" style={{ margin: 0 }}>
        <h3>🚸 Antar-jemput rutin</h3>
        <p className="small">Jadwal tetap ke sekolah, kampus, atau kantor. Bayar sekali untuk 1–{d.commuteMaxWeeks} minggu, hemat <b>{d.commuteDiscountPct}%</b> setiap perjalanan.</p>
        <ul className="small muted" style={{ margin: '6px 0 10px', paddingLeft: 18 }}>
          <li>Driver dicarikan otomatis sebelum jam jemput, diutamakan driver tetap yang sama.</li>
          <li>Ada PIN naik, lacak perjalanan, dan tombol SOS di setiap perjalanan.</li>
          <li>Jadwal yang dilewati atau dibatalkan, dananya kembali ke ProjekPay.</li>
        </ul>
        <Link to="/langganan/antar-jemput/baru" className="btn btn-primary block">Buat jadwal baru</Link>
      </div>
      {d.commutes.length > 0 && <p className="section-label">Jadwal kamu</p>}
      {d.commutes.map((c) => <CommuteCard key={c.id} c={c} />)}
    </div>
  );
}

function CommuteCard({ c }) {
  const status = { active: ['green', 'Aktif'], ended: ['', 'Selesai'], cancelled: ['red', 'Dihentikan'] }[c.status];
  return (
    <Link to={`/langganan/antar-jemput/${c.id}`} className="commute-card">
      <div className="row between"><b>{SERVICE_UI[c.service]?.icon} {c.pickup.name} ⇄ {c.destination.name}</b><span className={`tag ${status[0]}`}>{status[1]}</span></div>
      <small className="muted">{fmtSchedule(c)}</small>
      <small className="muted">{c.startDate} s.d. {c.endDate} • {c.stats.completed} selesai, {c.stats.upcoming} lagi</small>
      {c.status === 'active' && c.nextTrip && <small>Berikutnya: <b>{dayDate(c.nextTrip.date).dow}, {dayDate(c.nextTrip.date).day} {dayDate(c.nextTrip.date).month} {hhmm(c.nextTrip.scheduledAt)}</b> ({c.nextTrip.leg === 'go' ? 'berangkat' : 'pulang'})</small>}
    </Link>
  );
}

const tomorrow = () => { const d = new Date(Date.now() + 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function NewCommute() {
  const { api, user, refreshUser } = useSession();
  const { address } = useAddress();
  const toast = useToast();
  const nav = useNavigate();
  const prefill = useLocation().state?.from;
  const info = useLoad(() => api.get('/subscriptions'), []);
  const [f, setF] = useState(() => ({
    service: prefill?.service || 'ride', pickup: prefill?.pickup || address, destination: prefill?.destination || null,
    days: prefill?.days || [1, 2, 3, 4, 5], goTime: prefill?.goTime || '06:30', returnTime: prefill?.returnTime ?? '13:00',
    startDate: prefill?.startDate || tomorrow(), weeks: 4, notes: prefill?.notes || '',
  }));
  const [picker, setPicker] = useState(null);
  const [quote, setQuote] = useState(null);
  const [qErr, setQErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const maxWeeks = info.data?.commuteMaxWeeks || 4;
  useEffect(() => { refreshUser().catch(() => {}); }, [refreshUser]);
  useEffect(() => { if (f.weeks > maxWeeks) setF((x) => ({ ...x, weeks: maxWeeks })); }, [maxWeeks, f.weeks]);

  const body = useMemo(() => ({ ...f, returnTime: f.returnTime || undefined, notes: f.notes || undefined }), [f]);
  useEffect(() => {
    if (!f.pickup || !f.destination || !f.days.length) { setQuote(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      api.post('/subscriptions/commutes/quote', body).then((q) => { if (alive) { setQuote(q); setQErr(null); } })
        .catch((e) => { if (alive) { setQuote(null); setQErr(e.message); } });
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [api, body, f.pickup, f.destination, f.days.length]);

  const toggleDay = (n) => setF({ ...f, days: f.days.includes(n) ? f.days.filter((x) => x !== n) : [...f.days, n].sort() });
  const balance = user?.balance ?? 0;
  const pay = async () => {
    setBusy(true);
    try {
      const c = await api.post('/subscriptions/commutes', body);
      toast('Antar-jemput rutin aktif! Driver dicarikan otomatis sebelum jam jemput.', 'success');
      refreshUser().catch(() => {});
      nav(`/langganan/antar-jemput/${c.id}`, { replace: true });
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="page booking">
      <Header title="Jadwal antar-jemput" />
      <MapView height={180} markers={[f.pickup && { id: 'p', ...f.pickup, icon: 'pickup' }, f.destination && { id: 'd', ...f.destination, icon: 'dest' }].filter(Boolean)}
        route={toPoints(quote?.route) || (f.pickup && f.destination ? [f.pickup, f.destination] : null)} />
      <div className="card route-card">
        <button className="loc-row" onClick={() => setPicker('pickup')}>
          <span className="dot green" /><span className="grow"><small className="muted">Jemput di (mis. rumah)</small><b>{f.pickup?.name || 'Pilih lokasi'}</b></span><Icon name="chevron" size={18} />
        </button>
        <div className="divider" />
        <button className="loc-row" onClick={() => setPicker('dest')}>
          <span className="dot red" /><span className="grow"><small className="muted">Antar ke (mis. sekolah/kantor)</small><b className={f.destination ? '' : 'muted'}>{f.destination?.name || 'Pilih tujuan'}</b></span><Icon name="chevron" size={18} />
        </button>
      </div>

      <div className="card form-card">
        <Field label="Kendaraan">
          <div className="seg">{[['ride', '🛵 Motor'], ['car', '🚗 Mobil']].map(([k, l]) => <button key={k} type="button" className={f.service === k ? 'on' : ''} onClick={() => setF({ ...f, service: k })}>{l}</button>)}</div>
        </Field>
        <Field label="Hari">
          <div className="day-chips">{[1, 2, 3, 4, 5, 6, 7].map((n) => <button key={n} type="button" className={f.days.includes(n) ? 'on' : ''} onClick={() => toggleDay(n)}>{DAY_SHORT[n]}</button>)}</div>
        </Field>
        <div className="row gap top">
          <Field label="Jam jemput"><input type="time" value={f.goTime} onChange={(e) => setF({ ...f, goTime: e.target.value })} /></Field>
          <Field label="Jam pulang">
            {f.returnTime ? <input type="time" value={f.returnTime} onChange={(e) => setF({ ...f, returnTime: e.target.value })} /> : <input disabled value="Sekali jalan" />}
          </Field>
        </div>
        <label className="switch small"><input type="checkbox" checked={!!f.returnTime} onChange={(e) => setF({ ...f, returnTime: e.target.checked ? '13:00' : '' })} /> Pulang juga (jemput dari tujuan, antar kembali)</label>
        <div className="row gap top mt">
          <Field label="Mulai tanggal"><input type="date" value={f.startDate} min={tomorrow().slice(0, 10)} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
          <Field label="Lama">
            <select value={f.weeks} onChange={(e) => setF({ ...f, weeks: Number(e.target.value) })}>
              {Array.from({ length: maxWeeks }, (_, i) => i + 1).map((w) => <option key={w} value={w}>{w} minggu</option>)}
            </select>
          </Field>
        </div>
        <Field label="Catatan untuk driver (opsional)"><input value={f.notes} maxLength={250} placeholder="cth. Penumpang: Dimas, kelas 5, tunggu di gerbang" onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>

      {qErr && <p className="warn pad">{qErr}</p>}
      {quote && (
        <div className="card">
          <h4>Ringkasan</h4>
          <div className="kv"><span>{quote.tripCount} perjalanan • {quote.distanceKm} km</span><span>{rupiah(quote.price)}/trip</span></div>
          <div className="kv small muted"><span>Harga normal</span><s>{rupiah(quote.normalTotal)}</s></div>
          <div className="kv small green"><span>Hemat {quote.discountPct}%</span><span>−{rupiah(quote.normalTotal - quote.total)}</span></div>
          <div className="kv total"><span>Total bayar sekarang</span><b>{rupiah(quote.total)}</b></div>
          <small className="muted">Pertama: {dayDate(quote.trips[0].date).dow}, {dayDate(quote.trips[0].date).day} {dayDate(quote.trips[0].date).month} jam {quote.trips[0].time.replace(':', '.')} • terakhir {quote.endDate}</small>
          {quote.total > balance && <p className="warn">Saldo ProjekPay kurang {rupiah(quote.total - balance)}. <Link to="/pay?tab=topup">Top up</Link></p>}
        </div>
      )}

      <div className="sticky-cta">
        <Button className="block" disabled={!quote || quote.total > balance} loading={busy} onClick={pay}>
          {quote ? `Bayar ${rupiah(quote.total)} dengan ProjekPay` : 'Lengkapi jadwal'}
        </Button>
      </div>
      <PlacePicker open={picker === 'pickup'} onClose={() => setPicker(null)} onSelect={(p) => setF({ ...f, pickup: p })} title="Lokasi jemput" near={f.pickup} />
      <PlacePicker open={picker === 'dest'} onClose={() => setPicker(null)} onSelect={(p) => setF({ ...f, destination: p })} title="Tujuan" near={f.pickup} />
    </div>
  );
}

export function CommuteDetail() {
  const { id } = useParams();
  const { api, refreshUser } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const data = useLoad(() => api.get(`/subscriptions/commutes/${id}`), [id]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  useSocketEvent('order:update', (o) => { if (o.meta?.commute?.id === Number(id)) data.reload(); });
  useSocketEvent('wallet:update', () => data.reload());
  if (data.error) return <div className="page"><Header title="Antar-jemput" /><ErrorBox error={data.error} onRetry={data.reload} /></div>;
  const c = data.data;
  if (!c) return <div className="page"><Header title="Antar-jemput" /><Spinner /></div>;

  const act = async (fn, msg) => {
    setBusy(true);
    try { data.setData(await fn()); refreshUser().catch(() => {}); if (msg) toast(msg, 'success'); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const skip = (t) => {
    if (!window.confirm(`Lewati jadwal ${t.leg === 'go' ? 'berangkat' : 'pulang'} ${t.date} jam ${hhmm(t.scheduledAt)}? ${rupiah(t.price)} kembali ke ProjekPay.`)) return;
    act(() => api.post(`/subscriptions/commutes/${c.id}/trips/${t.id}/skip`), 'Jadwal dilewati, dana dikembalikan');
  };
  const scheduled = c.tripList.filter((t) => t.status === 'scheduled');
  const upcoming = c.tripList.filter((t) => ['scheduled', 'ongoing'].includes(t.status));
  const past = c.tripList.filter((t) => !['scheduled', 'ongoing'].includes(t.status));
  const shown = showAll ? upcoming : upcoming.slice(0, 6);
  const renew = () => {
    const next = new Date(c.endDate + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    const start = next.toISOString().slice(0, 10) > tomorrow() ? next.toISOString().slice(0, 10) : tomorrow();
    nav('/langganan/antar-jemput/baru', { state: { from: { ...c, startDate: start } } });
  };

  return (
    <div className="page">
      <Header title={`Antar-jemput ${c.code}`} />
      <MapView height={170} markers={[{ id: 'p', ...c.pickup, icon: 'pickup' }, { id: 'd', ...c.destination, icon: 'dest' }]} route={toPoints(c.route) || [c.pickup, c.destination]} />
      <div className="card">
        <div className="row between"><b>{c.serviceName}</b><span className={`tag ${c.status === 'active' ? 'green' : c.status === 'cancelled' ? 'red' : ''}`}>{{ active: 'Aktif', ended: 'Selesai', cancelled: 'Dihentikan' }[c.status]}</span></div>
        <RouteLines pickup={c.pickup} destination={c.destination} pickupLabel="Jemput" destLabel="Antar ke" />
        <p className="small">🗓️ {fmtSchedule(c)}<br />{c.startDate} s.d. {c.endDate}</p>
        {c.notes && <p className="small">📝 {c.notes}</p>}
        <div className="kv small"><span>{c.trips} perjalanan × {rupiah(c.price)}</span><b>{rupiah(c.total)}</b></div>
        <div className="kv small muted"><span>Selesai / akan datang / dikembalikan</span><span>{c.stats.completed} / {c.stats.upcoming} / {c.stats.refunded}</span></div>
      </div>

      <div className="card">
        <h4>Driver tetap</h4>
        {c.regularDriver ? (
          <div className="row gap">
            <Avatar name={c.regularDriver.name} size={44} />
            <div className="grow"><b>{c.regularDriver.name}</b><small className="muted">{c.regularDriver.vehicleName} • {c.regularDriver.plate} • ⭐ {c.regularDriver.rating}</small></div>
            {c.status === 'active' && <button className="link small" disabled={busy} onClick={() => window.confirm('Cari driver lain untuk jadwal berikutnya?') && act(() => api.post(`/subscriptions/commutes/${c.id}/reset-driver`), 'Driver tetap dilepas')}>Ganti</button>}
          </div>
        ) : <p className="muted small">Driver yang menyelesaikan perjalanan pertama akan jadi driver tetapmu dan selalu ditawari jadwalmu lebih dulu.</p>}
      </div>

      {upcoming.length > 0 && <p className="section-label pad-x">Jadwal berikutnya</p>}
      {shown.map((t) => <TripRow key={t.id} t={t} onSkip={c.status === 'active' && t.status === 'scheduled' ? () => skip(t) : null} busy={busy} />)}
      {upcoming.length > shown.length && <button className="link block center pad" onClick={() => setShowAll(true)}>Lihat semua ({upcoming.length})</button>}
      {past.length > 0 && <p className="section-label pad-x">Riwayat</p>}
      {past.slice().reverse().map((t) => <TripRow key={t.id} t={t} />)}

      <div className="pad grid-gap">
        {c.status === 'active' && scheduled.length > 0 && <Button variant="ghost" className="block danger" onClick={() => setCancelOpen(true)}>Hentikan langganan</Button>}
        {c.status !== 'active' && <Button className="block" onClick={renew}>Langganan lagi dengan jadwal ini</Button>}
        {c.status === 'active' && <Button variant="soft" className="block" onClick={renew}>Perpanjang (buat periode berikutnya)</Button>}
      </div>

      <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)} title="Hentikan antar-jemput">
        <p className="small">{scheduled.length} jadwal yang belum berjalan akan dibatalkan dan <b>{rupiah(scheduled.reduce((a, t) => a + t.price, 0))}</b> dikembalikan ke ProjekPay.</p>
        {upcoming.length > scheduled.length && <p className="muted small">Perjalanan yang sedang mencari driver atau berjalan tidak ikut dibatalkan; batalkan lewat halaman pesanannya.</p>}
        <Button variant="danger" className="block mt" loading={busy} onClick={() => { setCancelOpen(false); act(() => api.post(`/subscriptions/commutes/${c.id}/cancel`), 'Langganan dihentikan, dana dikembalikan'); }}>Hentikan & kembalikan dana</Button>
      </Sheet>
    </div>
  );
}

function TripRow({ t, onSkip, busy }) {
  const d = dayDate(t.date);
  const content = (
    <>
      <span className="when"><small>{d.dow}</small><b>{d.day}</b><small>{d.month}</small></span>
      <span className="grow">
        <b>{hhmm(t.scheduledAt)} • {t.leg === 'go' ? 'Berangkat' : 'Pulang'}</b>
        <small className={`tag ${TRIP_TAG[t.status] || ''}`}>{TRIP_LABEL[t.status]}</small>
        {t.note && <small className="muted">{t.note}</small>}
      </span>
    </>
  );
  if (t.orderId) return <Link to={`/order/${t.orderId}`} className="trip-row">{content}<Icon name="chevron" size={18} /></Link>;
  return <div className="trip-row">{content}{onSkip && <button className="link small" disabled={busy} onClick={onSkip}>Lewati</button>}</div>;
}
