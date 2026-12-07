import { useState } from 'react';
import { useSession, useLoad, useSocketEvent, useToast } from '../lib/session.jsx';
import { rupiah, fmtDate } from '../lib/format.js';
import { Button, ErrorBox, Spinner } from '../components/ui.jsx';
import { DAY_SHORT, TRIP_LABEL, fmtSchedule, planBenefit } from '../lib/subs.js';

const SERVICES = [['ride', 'ProjekRide'], ['car', 'ProjekCar'], ['food', 'ProjekFood (ongkir)'], ['send', 'ProjekSend'], ['mart', 'ProjekMart (ongkir)'], ['box', 'ProjekBox']];

export default function AdminSubscriptions() {
  const [tab, setTab] = useState('plans');
  const { api } = useSession();
  const sum = useLoad(() => api.get('/admin/subscriptions/summary'), []);
  const s = sum.data;
  return (
    <>
      <h1>Langganan</h1>
      {s && (
        <div className="kpis">
          <div className="kpi"><small>Paket hemat aktif</small><b>{s.activeSubs}</b></div>
          <div className="kpi"><small>Penjualan paket 30 hari</small><b>{rupiah(s.subRevenue30d)}</b></div>
          <div className="kpi"><small>Antar-jemput aktif</small><b>{s.activeCommutes}</b></div>
          <div className="kpi"><small>Antar-jemput dibayar 30 hari</small><b>{rupiah(s.commuteRevenue30d)}</b></div>
          <div className="kpi"><small>Perjalanan terjadwal</small><b>{s.tripsUpcoming}</b></div>
          <div className="kpi"><small>Driver berlangganan</small><b>{s.activeDriverSubs}</b></div>
          <div className="kpi"><small>Iuran driver 30 hari</small><b>{rupiah(s.driverSubRevenue30d)}</b></div>
        </div>
      )}
      <div className="seg mt">
        {[['plans', 'Paket hemat'], ['subs', 'Pelanggan paket'], ['commutes', 'Antar-jemput rutin'], ['driver', 'Langganan driver']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="mt">
        {tab === 'plans' && <Plans onChange={sum.reload} />}
        {tab === 'subs' && <Subs onChange={sum.reload} />}
        {tab === 'commutes' && <Commutes onChange={sum.reload} />}
        {tab === 'driver' && <DriverPlans onChange={sum.reload} />}
      </div>
    </>
  );
}

function Plans({ onChange }) {
  const { api } = useSession();
  const toast = useToast();
  const list = useLoad(() => api.get('/admin/subscriptions/plans'), []);
  const empty = { name: '', description: '', services: ['ride'], price: '', durationDays: '30', discountType: 'percent', discountValue: '', maxDiscount: '', quota: '' };
  const [f, setF] = useState(empty);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggleSvc = (k) => setF({ ...f, services: f.services.includes(k) ? f.services.filter((x) => x !== k) : [...f.services, k] });
  const create = async (e) => {
    e.preventDefault();
    const body = { ...f, price: Number(f.price), durationDays: Number(f.durationDays), discountValue: Number(f.discountValue),
      maxDiscount: f.maxDiscount === '' ? undefined : Number(f.maxDiscount), quota: f.quota === '' ? undefined : Number(f.quota), description: f.description || undefined };
    try { await api.post('/admin/subscriptions/plans', body); setF(empty); list.reload(); onChange(); toast('Paket dibuat', 'success'); }
    catch (e2) { toast(e2.message, 'error'); }
  };
  const patch = async (p, body) => { try { await api.patch(`/admin/subscriptions/plans/${p.id}`, body); list.reload(); } catch (e) { toast(e.message, 'error'); } };
  const editPrice = (p) => {
    const v = window.prompt(`Harga baru ${p.name} (pelanggan yang sudah beli tidak terpengaruh):`, p.price);
    if (v) patch(p, { price: Number(v) });
  };
  return (
    <>
      <form className="card" onSubmit={create}>
        <h3>Buat paket hemat</h3>
        <div className="promo-form plain">
          <input placeholder="Nama paket, cth. Hemat Ojek Bulanan" value={f.name} onChange={set('name')} required />
          <input placeholder="Deskripsi singkat" value={f.description} onChange={set('description')} />
          <input type="number" placeholder="Harga (Rp)" value={f.price} onChange={set('price')} required min={1000} />
          <input type="number" placeholder="Masa aktif (hari)" value={f.durationDays} onChange={set('durationDays')} required min={1} />
          <select value={f.discountType} onChange={set('discountType')}><option value="percent">Diskon persen (%)</option><option value="flat">Potongan tetap (Rp)</option></select>
          <input type="number" placeholder={f.discountType === 'percent' ? 'Diskon (%)' : 'Potongan (Rp)'} value={f.discountValue} onChange={set('discountValue')} required min={1} />
          <input type="number" placeholder="Maks. diskon per trip (Rp)" value={f.maxDiscount} onChange={set('maxDiscount')} />
          <input type="number" placeholder="Kuota trip (kosong = tanpa batas)" value={f.quota} onChange={set('quota')} />
        </div>
        <div className="row gap mt" style={{ flexWrap: 'wrap' }}>
          <small className="muted">Berlaku untuk:</small>
          {SERVICES.map(([k, l]) => <label key={k} className="switch small"><input type="checkbox" checked={f.services.includes(k)} onChange={() => toggleSvc(k)} /> {l}</label>)}
        </div>
        <p className="muted small">Diskon dipotong dari ongkos (bukan harga makanan/belanja atau biaya aplikasi) dan ditanggung platform; pendapatan driver tetap utuh.</p>
        <Button className="mt">Buat paket</Button>
      </form>
      <ErrorBox error={list.error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Paket</th><th>Manfaat</th><th>Layanan</th><th>Harga</th><th>Pelanggan aktif</th><th>Status</th></tr></thead>
          <tbody>{(list.data || []).map((p) => (
            <tr key={p.id}>
              <td><b>{p.name}</b><br /><small className="muted">{p.description}</small></td>
              <td className="small">{planBenefit(p)}</td>
              <td className="small">{p.services.join(', ')}</td>
              <td>{rupiah(p.price)} / {p.durationDays} hari <button className="link small" onClick={() => editPrice(p)}>Ubah</button></td>
              <td>{p.subscribers}</td>
              <td><button className={`link ${p.active ? '' : 'danger'}`} onClick={() => patch(p, { active: !p.active })}>{p.active ? 'Dijual' : 'Tidak dijual'}</button></td>
            </tr>
          ))}</tbody>
        </table>
        {list.data?.length === 0 && <p className="muted pad">Belum ada paket. Buat paket pertama di atas.</p>}
      </div>
    </>
  );
}

function Subs({ onChange }) {
  const { api } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('active');
  const list = useLoad(() => api.get(`/admin/subscriptions/subs${status ? `?status=${status}` : ''}`), [status]);
  const cancel = async (s) => {
    const v = window.prompt(`Hentikan paket ${s.name} milik ${s.user?.name}. Nominal refund ke saldo (0–${s.price}):`, '0');
    if (v === null) return;
    try { await api.post(`/admin/subscriptions/subs/${s.id}/cancel`, { refund: Number(v) || 0 }); list.reload(); onChange(); toast('Langganan dihentikan', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };
  return (
    <>
      <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 200 }}>
        <option value="active">Aktif</option><option value="expired">Berakhir</option><option value="cancelled">Dihentikan</option><option value="">Semua</option>
      </select>
      <div className="table-wrap mt">
        <table>
          <thead><tr><th>Pelanggan</th><th>Paket</th><th>Terpakai</th><th>Berlaku</th><th>Perpanjang otomatis</th><th>Status</th><th /></tr></thead>
          <tbody>{(list.data || []).map((s) => (
            <tr key={s.id}>
              <td>{s.user?.name}<br /><small className="muted">{s.user?.phone}</small></td>
              <td>{s.name}<br /><small className="muted">{rupiah(s.price)}</small></td>
              <td>{s.used}{s.quota != null ? ` / ${s.quota}` : ' trip'}</td>
              <td className="small">{fmtDate(s.startsAt, false)} – {fmtDate(s.endsAt, false)}</td>
              <td>{s.autoRenew ? 'Ya' : 'Tidak'}</td>
              <td><span className={`tag ${s.status === 'active' ? 'green' : s.status === 'cancelled' ? 'red' : ''}`}>{{ active: 'Aktif', expired: 'Berakhir', cancelled: 'Dihentikan' }[s.status]}</span></td>
              <td>{s.status === 'active' && <button className="link danger" onClick={() => cancel(s)}>Hentikan</button>}</td>
            </tr>
          ))}</tbody>
        </table>
        {list.data?.length === 0 && <p className="muted pad">Tidak ada data.</p>}
      </div>
    </>
  );
}

function Commutes({ onChange }) {
  const { api } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('active');
  const [open, setOpen] = useState(null);
  const list = useLoad(() => api.get(`/admin/subscriptions/commutes${status ? `?status=${status}` : ''}`), [status]);
  useSocketEvent('commute:update', () => list.reload());
  const cancel = async (c) => {
    const reason = window.prompt(`Hentikan antar-jemput ${c.code}? Semua jadwal yang belum berjalan dikembalikan ke saldo pelanggan.\nAlasan:`);
    if (reason === null) return;
    try { const r = await api.post(`/admin/subscriptions/commutes/${c.id}/cancel`, { reason }); list.reload(); onChange(); toast(`Dihentikan, ${rupiah(r.refunded)} dikembalikan`, 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };
  return (
    <>
      <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 200 }}>
        <option value="active">Aktif</option><option value="ended">Selesai</option><option value="cancelled">Dihentikan</option><option value="">Semua</option>
      </select>
      <div className="table-wrap mt">
        <table>
          <thead><tr><th>Kode</th><th>Pelanggan</th><th>Rute</th><th>Jadwal</th><th>Driver tetap</th><th>Perjalanan</th><th>Dibayar</th><th /></tr></thead>
          <tbody>{(list.data || []).map((c) => (
            <CommuteRow key={c.id} c={c} open={open === c.id} onOpen={() => setOpen(open === c.id ? null : c.id)} onCancel={() => cancel(c)} />
          ))}</tbody>
        </table>
        {list.data?.length === 0 && <p className="muted pad">Tidak ada data.</p>}
      </div>
    </>
  );
}

function CommuteRow({ c, open, onOpen, onCancel }) {
  return (
    <>
      <tr>
        <td><b>{c.code}</b><br /><span className={`tag ${c.status === 'active' ? 'green' : c.status === 'cancelled' ? 'red' : ''}`}>{{ active: 'Aktif', ended: 'Selesai', cancelled: 'Dihentikan' }[c.status]}</span></td>
        <td>{c.customer?.name}<br /><small className="muted">{c.customer?.phone}</small></td>
        <td className="small">{c.serviceName}: {c.pickup.name} ⇄ {c.destination.name}</td>
        <td className="small">{fmtSchedule(c)}<br />{c.startDate} – {c.endDate}</td>
        <td className="small">{c.regularDriver ? `${c.regularDriver.name} (${c.regularDriver.plate})` : '—'}</td>
        <td className="small">✅ {c.stats.completed} • ⏳ {c.stats.upcoming} • ↩️ {c.stats.refunded}</td>
        <td>{rupiah(c.total)}</td>
        <td><button className="link" onClick={onOpen}>{open ? 'Tutup' : 'Jadwal'}</button>{c.status === 'active' && <> · <button className="link danger" onClick={onCancel}>Hentikan</button></>}</td>
      </tr>
      {open && <tr><td colSpan={8} className="products-cell"><CommuteTrips id={c.id} /></td></tr>}
    </>
  );
}

function CommuteTrips({ id }) {
  const { api } = useSession();
  const d = useLoad(() => api.get(`/admin/subscriptions/commutes/${id}`), [id]);
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <Spinner />;
  return (
    <div className="small">
      {d.data.notes && <p>📝 {d.data.notes}</p>}
      <table>
        <thead><tr><th>Tanggal</th><th>Arah</th><th>Jam</th><th>Status</th><th>Pesanan</th></tr></thead>
        <tbody>{d.data.tripList.map((t) => (
          <tr key={t.id}>
            <td>{DAY_SHORT[new Date(t.date + 'T00:00:00Z').getUTCDay() || 7]}, {t.date}</td>
            <td>{t.leg === 'go' ? 'Berangkat' : 'Pulang'}</td>
            <td>{new Date(t.scheduledAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</td>
            <td>{TRIP_LABEL[t.status] || t.status}{t.note ? ` — ${t.note}` : ''}</td>
            <td>{t.orderCode || '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const VEHICLE = { any: 'Motor & mobil', bike: 'Motor', car: 'Mobil' };
const SUB_STATUS = { active: 'Aktif', expired: 'Berakhir', cancelled: 'Dihentikan' };

function DriverPlans({ onChange }) {
  const { api } = useSession();
  const toast = useToast();
  const list = useLoad(() => api.get('/admin/subscriptions/driver-plans'), []);
  const [status, setStatus] = useState('active');
  const subs = useLoad(() => api.get(`/admin/subscriptions/driver-subs${status ? `?status=${status}` : ''}`), [status]);
  const empty = { name: '', description: '', vehicle: 'bike', price: '', durationDays: '', commissionPct: '' };
  const [f, setF] = useState(empty);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const create = async (e) => {
    e.preventDefault();
    const body = { ...f, price: Number(f.price), durationDays: Number(f.durationDays), commissionPct: Number(f.commissionPct), description: f.description || undefined };
    try { await api.post('/admin/subscriptions/driver-plans', body); setF(empty); list.reload(); onChange(); toast('Paket driver dibuat', 'success'); }
    catch (e2) { toast(e2.message, 'error'); }
  };
  const patch = async (p, body) => { try { await api.patch(`/admin/subscriptions/driver-plans/${p.id}`, body); list.reload(); } catch (e) { toast(e.message, 'error'); } };
  const editPrice = (p) => {
    const v = window.prompt(`Harga baru ${p.name} (driver yang sudah beli tidak terpengaruh):`, p.price);
    if (v) patch(p, { price: Number(v) });
  };
  const cancel = async (s) => {
    const v = window.prompt(`Hentikan langganan ${s.name} milik ${s.user?.name}. Nominal refund ke saldo (0–${s.price}):`, '0');
    if (v === null) return;
    try { await api.post(`/admin/subscriptions/driver-subs/${s.id}/cancel`, { refund: Number(v) || 0 }); subs.reload(); onChange(); toast('Langganan dihentikan', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };
  return (
    <>
      <form className="card" onSubmit={create}>
        <h3>Buat paket langganan driver</h3>
        <div className="promo-form plain">
          <input placeholder="Nama paket, cth. Harian Motor" value={f.name} onChange={set('name')} required />
          <input placeholder="Deskripsi singkat" value={f.description} onChange={set('description')} />
          <select value={f.vehicle} onChange={set('vehicle')}>{Object.entries(VEHICLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input type="number" placeholder="Iuran (Rp)" value={f.price} onChange={set('price')} required min={1000} />
          <input type="number" placeholder="Masa aktif (hari), cth. 1 atau 7" value={f.durationDays} onChange={set('durationDays')} required min={1} max={90} />
          <input type="number" placeholder="Komisi selama langganan (%), cth. 0" value={f.commissionPct} onChange={set('commissionPct')} required min={0} max={50} />
        </div>
        <p className="muted small">Driver membayar iuran dari saldonya. Selama aktif, komisi atas ongkos memakai persentase paket (biasanya 0%); biaya aplikasi tetap masuk ke platform. Komisi paket harus lebih rendah dari komisi normal.</p>
        <Button className="mt">Buat paket</Button>
      </form>
      <ErrorBox error={list.error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Paket</th><th>Kendaraan</th><th>Komisi</th><th>Iuran</th><th>Driver aktif</th><th>Status</th></tr></thead>
          <tbody>{(list.data || []).map((p) => (
            <tr key={p.id}>
              <td><b>{p.name}</b><br /><small className="muted">{p.description}</small></td>
              <td>{VEHICLE[p.vehicle]}</td>
              <td>{p.commissionPct}%</td>
              <td>{rupiah(p.price)} / {p.durationDays} hari <button className="link small" onClick={() => editPrice(p)}>Ubah</button></td>
              <td>{p.subscribers}</td>
              <td><button className={`link ${p.active ? '' : 'danger'}`} onClick={() => patch(p, { active: !p.active })}>{p.active ? 'Dijual' : 'Tidak dijual'}</button></td>
            </tr>
          ))}</tbody>
        </table>
        {list.data?.length === 0 && <p className="muted pad">Belum ada paket driver.</p>}
      </div>

      <h3 className="mt">Driver berlangganan</h3>
      <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 200 }}>
        <option value="active">Aktif</option><option value="expired">Berakhir</option><option value="cancelled">Dihentikan</option><option value="">Semua</option>
      </select>
      <div className="table-wrap mt">
        <table>
          <thead><tr><th>Driver</th><th>Paket</th><th>Trip</th><th>Hemat komisi</th><th>Berlaku</th><th>Perpanjang otomatis</th><th>Status</th><th /></tr></thead>
          <tbody>{(subs.data || []).map((s) => (
            <tr key={s.id}>
              <td>{s.user?.name}<br /><small className="muted">{s.user?.phone}</small></td>
              <td>{s.name}<br /><small className="muted">{rupiah(s.price)} • komisi {s.commissionPct}%</small></td>
              <td>{s.trips}</td>
              <td>{rupiah(s.saved)}</td>
              <td className="small">{fmtDate(s.startsAt, false)} – {fmtDate(s.endsAt, false)}</td>
              <td>{s.autoRenew ? 'Ya' : 'Tidak'}</td>
              <td><span className={`tag ${s.status === 'active' ? 'green' : s.status === 'cancelled' ? 'red' : ''}`}>{SUB_STATUS[s.status]}</span></td>
              <td>{s.status === 'active' && <button className="link danger" onClick={() => cancel(s)}>Hentikan</button>}</td>
            </tr>
          ))}</tbody>
        </table>
        {subs.data?.length === 0 && <p className="muted pad">Tidak ada data.</p>}
      </div>
    </>
  );
}
