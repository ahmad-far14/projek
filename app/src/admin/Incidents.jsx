import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useSession, useLoad, useSocketEvent, useToast } from '../lib/session.jsx';
import { rupiah, statusLabel, fmtDate, fmtTime } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Button, ErrorBox, Spinner } from '../components/ui.jsx';
import MapView from '../components/MapView.jsx';
import { STATUS_TEXT, resizeImage, PhotoInput } from '../components/Safety.jsx';

/** Loud, hard-to-miss alert for urgent incidents (SOS, accident, unanswered check-ins). */
function beep() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = 'square'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, ac.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.3);
      o.connect(g).connect(ac.destination);
      o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.3);
    });
    setTimeout(() => ac.close(), 1500);
  } catch { /* audio blocked until the admin interacts with the page */ }
}

export function IncidentAlarm() {
  const [alerts, setAlerts] = useState([]);
  const nav = useNavigate();
  const timer = useRef(null);
  useSocketEvent('incident:new', (i) => {
    if (!i.urgent) return;
    setAlerts((a) => [i, ...a.filter((x) => x.id !== i.id)].slice(0, 3));
    beep();
    if (window.Notification?.permission === 'granted') new window.Notification(`🚨 ${i.typeLabel}`, { body: `${i.orderCode || ''} ${i.reporter?.name || ''}` });
  });
  useEffect(() => { if (window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {}); }, []);
  // keep beeping every 20s while an urgent alert is unacknowledged
  useEffect(() => {
    clearInterval(timer.current);
    if (alerts.length) timer.current = setInterval(beep, 20000);
    return () => clearInterval(timer.current);
  }, [alerts.length]);
  if (!alerts.length) return null;
  return (
    <div className="alarm-stack">
      {alerts.map((i) => (
        <div key={i.id} className="alarm">
          <Icon name="shield" size={20} />
          <span className="grow"><b>{i.typeLabel}</b> • {i.orderCode || 'tanpa pesanan'} • {i.reporter?.name} • {fmtTime(i.createdAt)}</span>
          <Button className="sm" onClick={() => { setAlerts((a) => a.filter((x) => x.id !== i.id)); nav(`/admin/incidents/${i.id}`); }}>Tangani</Button>
          <button className="icon-btn" onClick={() => setAlerts((a) => a.filter((x) => x.id !== i.id))} aria-label="Tutup"><Icon name="x" size={16} /></button>
        </div>
      ))}
    </div>
  );
}

export function Incidents() {
  const { api } = useSession();
  const [filter, setFilter] = useState('open');
  const list = useLoad(() => api.get(`/admin/incidents${filter ? `?status=${filter}` : ''}`), [filter]);
  useSocketEvent('incident:new', () => list.reload());
  useSocketEvent('incident:update', () => list.reload());
  return (
    <>
      <div className="row between"><h1>Insiden & keamanan</h1>
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="open">Belum selesai</option><option value="handling">Sedang ditangani</option><option value="claim">Proses klaim</option><option value="resolved">Selesai</option><option value="">Semua</option>
        </select>
      </div>
      <ErrorBox error={list.error} onRetry={list.reload} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>#</th><th>Jenis</th><th>Pesanan</th><th>Pelapor</th><th>Waktu</th><th>Status</th><th /></tr></thead>
          <tbody>{(list.data || []).map((i) => (
            <tr key={i.id} className={i.urgent && i.status === 'open' ? 'row-urgent' : ''}>
              <td>{i.id}</td>
              <td>{i.urgent && '🚨 '}{i.typeLabel}</td>
              <td>{i.orderCode || '—'}</td>
              <td>{i.reporter.name} <small className="muted">({i.reporter.role === 'customer' ? 'penumpang' : i.reporter.role === 'driver' ? 'driver' : 'sistem'})</small></td>
              <td>{fmtDate(i.createdAt)}</td>
              <td><span className={`tag ${i.status === 'resolved' ? 'green' : i.status === 'open' ? 'red' : 'blue'}`}>{STATUS_TEXT[i.status]}</span></td>
              <td><Link to={`/admin/incidents/${i.id}`}>Buka</Link></td>
            </tr>
          ))}</tbody>
        </table>
        {list.data?.length === 0 && <p className="muted pad">Tidak ada insiden.</p>}
      </div>
    </>
  );
}

function Party({ title, p, onSuspend }) {
  if (!p) return <div className="card"><h3>{title}</h3><p className="muted">—</p></div>;
  return (
    <div className="card">
      <h3>{title}</h3>
      <p><b>{p.name}</b> {!p.isActive && <span className="tag red">nonaktif</span>}<br /><a href={`tel:${p.phone}`}>{p.phone}</a></p>
      <p className="small">Kontak darurat: {p.emergencyContact ? <><b>{p.emergencyContact.name}</b> • <a href={`tel:${p.emergencyContact.phone}`}>{p.emergencyContact.phone}</a></> : <span className="muted">belum diisi</span>}</p>
      {p.isActive && <button className="link danger small" onClick={() => onSuspend(p)}>Nonaktifkan akun</button>}
    </div>
  );
}

export function IncidentDetail() {
  const { id } = useParams();
  const { api } = useSession();
  const toast = useToast();
  const inc = useLoad(() => api.get(`/admin/incidents/${id}`), [id]);
  const [note, setNote] = useState('');
  const [comp, setComp] = useState({ userId: '', amount: '', note: '' });
  const [busy, setBusy] = useState(false);
  useSocketEvent('incident:update', (u) => { if (u.id === Number(id)) inc.reload(); });
  useSocketEvent('order:update', (o) => { if (o.id === inc.data?.orderId) inc.reload(); });

  const act = async (fn, ok) => {
    setBusy(true);
    try { await fn(); await inc.reload(); if (ok) toast(ok, 'success'); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const i = inc.data;
  if (!i) return inc.error ? <ErrorBox error={inc.error} onRetry={inc.reload} /> : <Spinner />;

  const trail = i.trail.map((p) => ({ lat: p.lat, lng: p.lng }));
  const markers = [
    i.order?.pickup && { id: 'p', ...i.order.pickup, icon: 'pickup' },
    i.order?.destination && { id: 'd', ...i.order.destination, icon: 'dest' },
    i.lat != null && { id: 'x', lat: i.lat, lng: i.lng, icon: 'pickup', label: 'Lokasi insiden' },
  ].filter(Boolean);
  const suspend = (p) => window.confirm(`Nonaktifkan akun ${p.name}?`) && act(() => api.patch(`/admin/users/${p.id}`, { isActive: false }), 'Akun dinonaktifkan');

  return (
    <>
      <div className="row between">
        <h1>{i.urgent && '🚨 '}#{i.id} {i.typeLabel}</h1>
        <select value={i.status} disabled={busy} onChange={(e) => act(() => api.patch(`/admin/incidents/${i.id}`, { status: e.target.value }), 'Status diperbarui')}>
          {Object.entries(STATUS_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <p className="muted">{fmtDate(i.createdAt)} • dilaporkan oleh {i.reporter.name} ({i.source === 'auto' ? 'deteksi otomatis' : i.reporter.role}){i.orderCode && <> • pesanan <b>{i.orderCode}</b> ({statusLabel({ status: i.orderStatus })})</>}</p>
      {i.description && <div className="card">{i.description}</div>}

      <div className="admin-grid">
        <div className="card">
          <h3>Peta & jejak perjalanan ({i.trail.length} titik)</h3>
          <MapView height={340} markers={markers} route={trail.length > 1 ? trail : null}
            fit={[...trail, ...markers].length ? [...trail, ...markers] : undefined} fitKey={`${i.id}-${trail.length}`} />
          {i.lat != null && <p className="small">Lokasi: <a href={`https://maps.google.com/?q=${i.lat},${i.lng}`} target="_blank" rel="noreferrer">{i.lat.toFixed(5)}, {i.lng.toFixed(5)}</a>
            {i.trail.length > 0 && <> • kecepatan terakhir {i.trail.at(-1).speed ?? '-'} km/j</>}</p>}
        </div>
        <div>
          <div className="party-grid">
            <Party title="Penumpang" p={i.customer} onSuspend={suspend} />
            <Party title="Driver" p={i.driver} onSuspend={suspend} />
          </div>
          <div className="card">
            <h3>Tindakan</h3>
            <div className="row gap wrap">
              {['accepted', 'arrived', 'on_trip'].includes(i.orderStatus) && <Button className="sm" variant="danger" disabled={busy} onClick={() => window.confirm('Bekukan perjalanan? Dana penumpang dikembalikan dan driver ditahan.') && act(() => api.post(`/admin/incidents/${i.id}/freeze`), 'Perjalanan dibekukan')}>Bekukan perjalanan</Button>}
              {i.driver && i.customer && <Button className="sm" variant="ghost" disabled={busy} onClick={() => act(() => api.post(`/admin/incidents/${i.id}/block`), 'Pasangan diblokir')}>Jangan pertemukan lagi</Button>}
              <a className="btn btn-soft sm" href="tel:112">Telepon 112</a>
            </div>
            {i.order && (
              <form className="row gap wrap mt" onSubmit={(e) => { e.preventDefault(); act(() => api.post(`/admin/incidents/${i.id}/compensate`, { userId: Number(comp.userId), amount: Number(comp.amount), note: comp.note || undefined }), 'Kompensasi dikirim').then(() => setComp({ userId: '', amount: '', note: '' })); }}>
                <select value={comp.userId} onChange={(e) => setComp({ ...comp, userId: e.target.value })} required>
                  <option value="">Kompensasi ke…</option>
                  {i.customer && <option value={i.customer.id}>Penumpang: {i.customer.name}</option>}
                  {i.driver && <option value={i.driver.id}>Driver: {i.driver.name}</option>}
                </select>
                <input type="number" min={1000} placeholder="Nominal" value={comp.amount} onChange={(e) => setComp({ ...comp, amount: e.target.value })} required />
                <input placeholder="Keterangan" value={comp.note} onChange={(e) => setComp({ ...comp, note: e.target.value })} maxLength={200} />
                <Button className="sm" disabled={busy}>Kirim</Button>
              </form>
            )}
            {i.compensations.map((c, k) => <div key={k} className="kv small"><span>{c.name} • {fmtDate(c.createdAt)}</span><b>{rupiah(c.amount)}</b></div>)}
            <p className="small mt">No. laporan polisi: <b>{i.policeReportNo || '—'}</b> • Rumah sakit: <b>{i.hospital || '—'}</b></p>
          </div>
        </div>
      </div>

      <div className="admin-grid">
        <div className="card">
          <h3>Catatan penanganan</h3>
          {i.notes.map((n) => <div key={n.id} className="note"><small className="muted">{fmtDate(n.createdAt)} • {n.author}</small><p>{n.body}</p></div>)}
          <form className="row gap" onSubmit={(e) => { e.preventDefault(); act(() => api.post(`/admin/incidents/${i.id}/notes`, { body: note })).then(() => setNote('')); }}>
            <input className="grow" placeholder="cth. Sudah menelepon penumpang, kondisi aman" value={note} onChange={(e) => setNote(e.target.value)} required minLength={2} />
            <Button className="sm" disabled={busy}>Simpan</Button>
          </form>
        </div>
        <div className="card">
          <h3>Foto bukti ({i.photos.length})</h3>
          <div className="photo-grid">{i.photos.map((p) => <a key={p.id} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="Bukti" /></a>)}</div>
          <PhotoInput disabled={busy} onPick={async (f) => act(async () => api.post(`/admin/incidents/${i.id}/photos`, { image: await resizeImage(f) }), 'Foto ditambahkan')} />
          <h3 className="mt">Chat penumpang–driver ({i.messages.length})</h3>
          {i.messages.length ? i.messages.map((m, k) => <div key={k} className="small"><b>{m.sender}</b> <span className="muted">{fmtTime(m.createdAt)}</span>: {m.body}</div>) : <p className="muted small">Tidak ada chat.</p>}
        </div>
      </div>
    </>
  );
}

const DOC_LABEL = { ktp: 'KTP', sim: 'SIM', stnk: 'STNK', selfie: 'Foto diri' };

export function DriverDocs({ userId }) {
  const { api } = useSession();
  const docs = useLoad(() => api.get(`/admin/users/${userId}/documents`), [userId]);
  if (!docs.data) return <Spinner />;
  return (
    <div className="doc-strip">
      {docs.data.map((d) => (
        <a key={d.type} href={d.url || undefined} target="_blank" rel="noreferrer" className={d.uploaded ? '' : 'missing'}>
          {d.url ? <img src={d.url} alt={DOC_LABEL[d.type]} /> : <span>✕</span>}<small>{DOC_LABEL[d.type]}</small>
        </a>
      ))}
    </div>
  );
}
