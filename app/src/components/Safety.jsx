import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useSession, useSocketEvent, useToast, useLoad } from '../lib/session.jsx';
import { fmtDate } from '../lib/format.js';
import Icon from './Icon.jsx';
import { Button, Sheet, Field, Header, Spinner, ErrorBox, Empty } from './ui.jsx';
import MapView, { toPoints } from './MapView.jsx';

/** Current device position, or {} if unavailable within a few seconds (never blocks an SOS). */
export function getPosition(timeout = 4000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({});
    const t = setTimeout(() => resolve({}), timeout);
    navigator.geolocation.getCurrentPosition(
      (g) => { clearTimeout(t); resolve({ lat: g.coords.latitude, lng: g.coords.longitude }); },
      () => { clearTimeout(t); resolve({}); },
      { enableHighAccuracy: true, timeout, maximumAge: 30000 },
    );
  });
}

/** Shrink a photo on the device before upload (max 1280px, JPEG by default). */
export function resizeImage(file, max = 1280, type = 'image/jpeg') {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(type, 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('File bukan gambar')); };
    img.src = url;
  });
}

export const STATUS_TEXT = { open: 'Baru', handling: 'Sedang ditangani', claim: 'Proses klaim', resolved: 'Selesai' };
const base = (ns) => (ns === 'driver' ? '/driver' : '');

// ------------------------------------------------------------------ SOS

const FIRST_AID = [
  'Pindah ke tempat aman, jauh dari lalu lintas. Nyalakan lampu hazard.',
  'Jangan memindahkan korban yang mungkin cedera leher/punggung kecuali ada bahaya (api, tertabrak).',
  'Tekan luka yang berdarah dengan kain bersih.',
  'Foto lokasi, kendaraan, dan plat nomor pihak lain bila aman.',
  'Untuk klaim asuransi, buat laporan polisi (Laka Lantas) dan simpan nomornya.',
];

export function SosSheet({ open, onClose, orderId }) {
  const { api, ns } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const [sent, setSent] = useState(null);
  useEffect(() => { if (!open) setSent(null); }, [open]);

  const send = async (kind) => {
    if (kind === 'accident' && !window.confirm('Laporkan kecelakaan? Perjalanan akan dihentikan dan tim Projek segera menghubungimu.')) return;
    setBusy(kind);
    try {
      const pos = await getPosition();
      const inc = await api.post('/safety/sos', { kind, orderId, ...pos });
      setSent(inc);
      try { navigator.vibrate?.(300); } catch { /* ignore */ }
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(null); }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Darurat">
      {sent ? (
        <div className="sos-sent">
          <div className="big-check sos"><Icon name="shield" size={36} /></div>
          <h3>{sent.type === 'accident' ? 'Laporan kecelakaan terkirim' : 'Sinyal darurat terkirim'}</h3>
          <p className="muted small">Tim keamanan Projek sudah menerima lokasimu dan akan segera menghubungi. Kontak daruratmu juga diberi tahu.</p>
          <Link className="btn btn-soft block" to={`${base(ns)}/laporan/${sent.id}`} onClick={onClose}>Lihat & lengkapi laporan</Link>
        </div>
      ) : (
        <>
          <p className="muted small">Gunakan bila kamu merasa tidak aman atau terjadi kecelakaan. Lokasimu akan dikirim ke tim Projek.</p>
          <Button variant="danger" className="block sos-btn" loading={busy === 'sos'} disabled={!!busy} onClick={() => send('sos')}>
            <Icon name="shield" size={20} /> Kirim SOS ke tim Projek
          </Button>
          <Button variant="ghost" className="block mt danger-outline" loading={busy === 'accident'} disabled={!!busy} onClick={() => send('accident')}>
            🚑 Laporkan kecelakaan
          </Button>
        </>
      )}
      <div className="dial-grid">
        <a href="tel:112"><b>112</b><small>Darurat</small></a>
        <a href="tel:110"><b>110</b><small>Polisi</small></a>
        <a href="tel:118"><b>118/119</b><small>Ambulans</small></a>
        <a href="tel:113"><b>113</b><small>Damkar</small></a>
      </div>
      <details className="first-aid">
        <summary>Langkah pertama saat kecelakaan</summary>
        <ol>{FIRST_AID.map((t) => <li key={t}>{t}</li>)}</ol>
      </details>
    </Sheet>
  );
}

export function SosButton({ orderId, className = '' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={`sos-fab ${className}`} onClick={() => setOpen(true)} aria-label="Darurat"><Icon name="shield" size={18} /> SOS</button>
      <SosSheet open={open} onClose={() => setOpen(false)} orderId={orderId} />
    </>
  );
}

// ------------------------------------------------------------------ automatic check-ins

/** Mounted once per app: shows "are you OK?" prompts pushed by the server. */
export function SafetyCheckHost() {
  const { api, token, ns } = useSession();
  const toast = useToast();
  const [checks, setChecks] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState(null);

  useEffect(() => {
    if (!token) return;
    api.get('/safety/checks').then(setChecks).catch(() => {});
  }, [api, token]);
  useEffect(() => { if (!checks.length) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [checks.length]);

  useSocketEvent('safety:check', (c) => {
    setChecks((l) => (l.some((x) => x.id === c.id) ? l : [...l, c]));
    try { navigator.vibrate?.([400, 200, 400, 200, 400]); } catch { /* ignore */ }
  });
  useSocketEvent('safety:check_closed', ({ id }) => setChecks((l) => l.filter((x) => x.id !== id)));
  useSocketEvent('safety:alert', (a) => setAlert(a));

  const c = checks[0];
  const answer = async (a) => {
    setBusy(true);
    try {
      const r = await api.post(`/safety/checks/${c.id}`, { answer: a });
      setChecks((l) => l.filter((x) => x.id !== c.id));
      if (r.incident) toast('Tim Projek sudah diberi tahu dan akan segera menghubungimu', 'success');
      else toast('Terima kasih, hati-hati di jalan!');
    } catch (e) { toast(e.message, 'error'); setChecks((l) => l.filter((x) => x.id !== c.id)); } finally { setBusy(false); }
  };

  return (
    <>
      {c && (
        <div className="offer-backdrop safety-check">
          <div className="offer">
            <div className="offer-head"><span><Icon name="shield" size={18} /> Cek keamanan</span><span className="countdown">{Math.max(0, Math.ceil((c.expiresAt - now) / 1000))}s</span></div>
            <h3>{c.message}</h3>
            <p className="small muted">Jika tidak dijawab, tim Projek dan kontak daruratmu akan diberi tahu.</p>
            <Button className="block" loading={busy} onClick={() => answer('safe')}>Saya aman</Button>
            <div className="row gap mt">
              <Button variant="danger" className="grow" disabled={busy} onClick={() => answer('help')}>Butuh bantuan</Button>
              <Button variant="ghost" className="grow danger-outline" disabled={busy} onClick={() => answer('accident')}>Kecelakaan</Button>
            </div>
          </div>
        </div>
      )}
      <Sheet open={!!alert} onClose={() => setAlert(null)} title="Pemberitahuan keamanan">
        <p>{alert?.message}</p>
        <div className="dial-grid"><a href="tel:112"><b>112</b><small>Darurat</small></a><a href="tel:118"><b>118/119</b><small>Ambulans</small></a></div>
        {alert?.incidentId && <Link className="btn btn-soft block mt" to={`${base(ns)}/laporan/${alert.incidentId}`} onClick={() => setAlert(null)}>Lihat laporan</Link>}
      </Sheet>
    </>
  );
}

// ------------------------------------------------------------------ reports

export function ReportSheet({ open, onClose, order, onDone }) {
  const { api, ns } = useSession();
  const toast = useToast();
  const [types, setTypes] = useState([]);
  const [f, setF] = useState({ type: '', description: '', blockOther: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    api.get('/safety/types').then((t) => {
      const list = t.filter((x) => (ns === 'driver' ? x.key !== 'wrong_person' && x.key !== 'reckless' : x.key !== 'passenger_problem'));
      setTypes(list);
      setF({ type: list[0]?.key || '', description: '', blockOther: false });
    }).catch(() => {});
  }, [open, api, ns]);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const inc = await api.post('/safety/incidents', { orderId: order.id, ...f });
      toast('Laporan terkirim. Tim kami akan menindaklanjuti.', 'success');
      onClose(); onDone?.(inc);
    } catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };
  const other = ns === 'driver' ? 'penumpang' : 'driver';
  return (
    <Sheet open={open} onClose={onClose} title="Laporkan masalah">
      <form onSubmit={submit}>
        <p className="muted small">Pesanan {order?.code}. Laporanmu dirahasiakan dari {other}.</p>
        <Field label="Jenis masalah">
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
        </Field>
        <Field label="Ceritakan kejadiannya"><textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required minLength={5} maxLength={1000} rows={4} /></Field>
        <label className="check-row"><input type="checkbox" checked={f.blockOther} onChange={(e) => setF({ ...f, blockOther: e.target.checked })} /> Jangan pertemukan saya dengan {other} ini lagi</label>
        <Button className="block mt" loading={busy}>Kirim laporan</Button>
      </form>
    </Sheet>
  );
}

export function IncidentList() {
  const { api, ns } = useSession();
  const list = useLoad(() => api.get('/safety/incidents'), []);
  return (
    <div className="page">
      <Header title="Laporan keamanan" />
      {list.loading && !list.data ? <Spinner /> : <ErrorBox error={list.error} onRetry={list.reload} />}
      {list.data && (list.data.length ? list.data.map((i) => (
        <Link key={i.id} to={`${base(ns)}/laporan/${i.id}`} className="order-row">
          <span className={`service-icon sm ${i.urgent ? 'urgent' : ''}`}><Icon name="shield" size={18} /></span>
          <span className="grow"><b>{i.typeLabel}</b><small className="muted">{i.orderCode || 'Tanpa pesanan'} • {fmtDate(i.createdAt)}</small></span>
          <small className={`tag ${i.status === 'resolved' ? 'green' : 'red'}`}>{STATUS_TEXT[i.status]}</small>
        </Link>
      )) : <Empty icon="🛡️" title="Belum ada laporan" text="Semoga perjalananmu selalu aman." />)}
    </div>
  );
}

export function PhotoInput({ onPick, label = 'Tambah foto', disabled }) {
  const ref = useRef(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f); }} />
      <Button type="button" variant="soft" disabled={disabled} onClick={() => ref.current?.click()}><Icon name="camera" size={16} /> {label}</Button>
    </>
  );
}

export function IncidentPage() {
  const { id } = useParams();
  const { api } = useSession();
  const toast = useToast();
  const inc = useLoad(() => api.get(`/safety/incidents/${id}`), [id]);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const i = inc.data;
  useEffect(() => { if (i && !f) setF({ policeReportNo: i.policeReportNo || '', hospital: i.hospital || '', note: '' }); }, [i, f]);
  useSocketEvent('incident:status', (u) => { if (u.id === Number(id)) inc.reload(); });

  const upload = async (file) => {
    setBusy(true);
    try { inc.setData(await api.post(`/safety/incidents/${id}/photos`, { image: await resizeImage(file) })); toast('Foto ditambahkan', 'success'); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { inc.setData(await api.patch(`/safety/incidents/${id}`, { ...f, note: f.note || undefined })); setF({ ...f, note: '' }); toast('Laporan diperbarui', 'success'); }
    catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };

  if (!i) return <div className="page"><Header title="Laporan" />{inc.error ? <ErrorBox error={inc.error} onRetry={inc.reload} /> : <Spinner />}</div>;
  const closed = i.status === 'resolved';
  return (
    <div className="page">
      <Header title={`Laporan #${i.id}`} />
      <div className={`incident-head ${i.urgent ? 'urgent' : ''}`}>
        <Icon name="shield" size={28} />
        <div className="grow"><b>{i.typeLabel}</b><small>{i.orderCode || 'Tanpa pesanan'} • {fmtDate(i.createdAt)}</small></div>
        <span className="tag">{STATUS_TEXT[i.status]}</span>
      </div>
      {i.description && <div className="card small">{i.description}</div>}
      {!closed && i.urgent && <p className="small muted">Tim keamanan Projek sedang menangani. Jika situasi memburuk, hubungi <a href="tel:112">112</a>.</p>}
      <h4>Foto bukti</h4>
      <div className="photo-grid">
        {i.photos.map((p) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="Bukti" /></a>)}
        {!i.photos.length && <p className="muted small">Belum ada foto. Foto lokasi, kendaraan, dan kerusakan membantu proses klaim.</p>}
      </div>
      {!closed && <PhotoInput onPick={upload} disabled={busy} />}
      {f && !closed && (
        <form onSubmit={save} className="mt">
          <Field label="No. laporan polisi (opsional)"><input value={f.policeReportNo} onChange={(e) => setF({ ...f, policeReportNo: e.target.value })} maxLength={60} placeholder="cth. LP/123/XII/2026" /></Field>
          <Field label="Rumah sakit / klinik (opsional)"><input value={f.hospital} onChange={(e) => setF({ ...f, hospital: e.target.value })} maxLength={120} /></Field>
          <Field label="Tambahan informasi"><textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={1000} rows={3} /></Field>
          <Button className="block" loading={busy}>Simpan</Button>
        </form>
      )}
      {closed && <div className="card small">No. laporan polisi: {i.policeReportNo || '-'}<br />Rumah sakit: {i.hospital || '-'}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ public live trip page

const TRACK_STATUS = { searching: 'Mencari driver', accepted: 'Driver menuju titik jemput', arrived: 'Driver di titik jemput', on_trip: 'Dalam perjalanan', incident: 'Perjalanan dihentikan (insiden)' };

export function TrackPage() {
  const { token } = useParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`/api/track/${token}`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Link tidak valid');
      if (alive) { setD(j); setErr(null); }
    }).catch((e) => alive && setErr(e));
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [token]);

  if (err && !d) return <div className="page"><Header title="Lacak perjalanan" back={false} /><ErrorBox error={err} /></div>;
  if (!d) return <Spinner />;
  if (!d.live) {
    return (
      <div className="page done">
        <Header title="Lacak perjalanan" back={false} />
        <div className="empty-icon">{d.status === 'completed' ? '✅' : 'ℹ️'}</div>
        <h2>{d.status === 'completed' ? `${d.passenger} sudah sampai tujuan` : 'Perjalanan sudah berakhir'}</h2>
        <p className="muted center">Lokasi tidak lagi dibagikan.</p>
      </div>
    );
  }
  const markers = [
    { id: 'p', ...d.pickup, icon: 'pickup' }, { id: 'd', ...d.destination, icon: 'dest' },
    d.driver?.lat != null && { id: 'v', lat: d.driver.lat, lng: d.driver.lng, icon: 'bike' },
  ].filter(Boolean);
  return (
    <div className="page tracking">
      <Header title="Lacak perjalanan" back={false} />
      <MapView height={360} markers={markers} route={toPoints(d.route) || [d.pickup, d.destination]}
        fit={[d.pickup, d.destination, d.driver?.lat != null && d.driver].filter(Boolean)} fitKey={d.status} />
      <div className="track-panel">
        <div className={`status-pill ${d.status === 'incident' ? 'red' : ''}`}>{TRACK_STATUS[d.status] || d.status}</div>
        <p><b>{d.passenger}</b> sedang menggunakan {d.serviceName} • {d.code}</p>
        {d.driver && <p className="small">Driver: <b>{d.driver.name}</b> • {d.driver.vehicleName} • <b>{d.driver.plate}</b></p>}
        <p className="small muted">Dari {d.pickup.name} ke {d.destination.name}. Diperbarui otomatis setiap 5 detik.</p>
        <p className="small">Khawatir? Hubungi {d.passenger} atau <a href="tel:112">112</a>.</p>
      </div>
    </div>
  );
}

/** Emergency contact editor (customer & driver): alerted when the user presses SOS, has an accident or misses a safety check. */
export function EmergencyContactSheet({ open, onClose, onSaved }) {
  const { api, user } = useSession();
  const toast = useToast();
  const [ec, setEc] = useState({ name: '', phone: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setEc({ name: user?.emergencyContact?.name || '', phone: user?.emergencyContact?.phone || '' });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api.patch('/auth/me', { name: user.name, email: user.email || undefined, emergencyName: ec.name, emergencyPhone: ec.phone });
      await onSaved?.(r.user);
      onClose(); toast(ec.phone ? 'Kontak darurat disimpan' : 'Kontak darurat dihapus', 'success');
    } catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Kontak darurat">
      <form onSubmit={save}>
        <p className="muted small">Orang ini akan menerima SMS/WhatsApp berisi lokasimu jika kamu menekan SOS, mengalami kecelakaan, atau tidak merespons cek keamanan.</p>
        <Field label="Nama"><input value={ec.name} onChange={(e) => setEc({ ...ec, name: e.target.value })} required={!!ec.phone} maxLength={60} placeholder="cth. Ibu" /></Field>
        <Field label="Nomor HP"><input inputMode="tel" value={ec.phone} onChange={(e) => setEc({ ...ec, phone: e.target.value })} placeholder="08xxxxxxxxxx" /></Field>
        <Button className="block" loading={busy}>Simpan</Button>
      </form>
    </Sheet>
  );
}
