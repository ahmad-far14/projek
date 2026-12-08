import { useState } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { SessionProvider, useSession, useLoad, useSocketEvent, useToast } from '../lib/session.jsx';
import { rupiah, statusLabel, fmtDate, ACTIVE } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Button, Field, Logo, BrandName, ErrorBox, Spinner } from '../components/ui.jsx';
import MapView from '../components/MapView.jsx';
import { Incidents, IncidentDetail, IncidentAlarm, DriverDocs } from './Incidents.jsx';
import AdminWithdrawals from './Withdrawals.jsx';
import AdminSubscriptions from './Subscriptions.jsx';
import DemoLogin from '../components/DemoLogin.jsx';
import { ThemeSettings, PlatformSettings, AdminAccounts, AuditLog } from './Root.jsx';

export default function AdminApp() {
  return (
    <SessionProvider ns="admin">
      <Routes>
        <Route path="login" element={<AdminLogin />} />
        <Route path="*" element={<Guard><Layout /></Guard>} />
      </Routes>
    </SessionProvider>
  );
}

function Guard({ children }) {
  const { token, ready } = useSession();
  if (!token) return <Navigate to="/admin/login" replace />;
  if (!ready) return <Spinner />;
  return children;
}

function AdminLogin() {
  const { api, login } = useSession();
  const nav = useNavigate();
  const [f, setF] = useState({ phone: '', password: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api.post('/auth/login', { ...f, role: 'admin' }); login(r.token, r.user); nav('/admin', { replace: true }); }
    catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="admin-login">
      <form className="card" onSubmit={submit}>
        <div className="row gap"><Logo size={40} white={false} /><h2><BrandName suffix=" Admin" /></h2></div>
        <ErrorBox error={err} />
        <Field label="Nomor HP"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required /></Field>
        <Field label="Kata sandi"><input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
        <Button className="block" loading={busy}>Masuk</Button>
        <DemoLogin />
      </form>
    </div>
  );
}

function Layout() {
  const { user, logout } = useSession();
  const links = [['', 'grid', 'Dashboard'], ['orders', 'receipt', 'Pesanan'], ['incidents', 'shield', 'Insiden'], ['drivers', 'car', 'Driver'], ['users', 'users', 'Pelanggan'],
    ['langganan', 'calendar', 'Langganan'], ['pencairan', 'wallet', 'Pencairan'], ['promos', 'tag', 'Promo'], ['merchants', 'store', 'Merchant']];
  const rootLinks = [['root/tema', 'palette', 'Tema & Brand'], ['root/pengaturan', 'settings', 'Pengaturan'], ['root/admin', 'key', 'Admin & Root'], ['root/log', 'history', 'Log aktivitas']];
  return (
    <div className="admin">
      <aside>
        <div className="brand"><Logo size={30} white={false} /><b><BrandName suffix={user?.isRoot ? ' Root' : ' Admin'} /></b></div>
        {links.map(([to, icon, label]) => <NavLink key={to} to={`/admin/${to}`} end><Icon name={icon} size={18} /> {label}</NavLink>)}
        {user?.isRoot && <>
          <small className="nav-label">Root</small>
          {rootLinks.map(([to, icon, label]) => <NavLink key={to} to={`/admin/${to}`} end><Icon name={icon} size={18} /> {label}</NavLink>)}
        </>}
        <div className="grow" />
        <small className="muted">{user?.name}</small>
        <button className="link" onClick={logout}><Icon name="logout" size={16} /> Keluar</button>
      </aside>
      <main>
        <IncidentAlarm />
        <Routes>
          <Route path="" element={<Dashboard />} />
          <Route path="orders" element={<Orders />} />
          <Route path="incidents" element={<Incidents />} />
          <Route path="incidents/:id" element={<IncidentDetail />} />
          <Route path="drivers" element={<Users role="driver" />} />
          <Route path="users" element={<Users role="customer" />} />
          <Route path="promos" element={<Promos />} />
          <Route path="merchants" element={<Merchants />} />
          <Route path="langganan" element={<AdminSubscriptions />} />
          <Route path="pencairan" element={<AdminWithdrawals />} />
          {user?.isRoot && <>
            <Route path="root/tema" element={<ThemeSettings />} />
            <Route path="root/pengaturan" element={<PlatformSettings />} />
            <Route path="root/admin" element={<AdminAccounts />} />
            <Route path="root/log" element={<AuditLog />} />
          </>}
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function Dashboard() {
  const { api } = useSession();
  const stats = useLoad(() => api.get('/admin/stats'), []);
  const live = useLoad(() => api.get('/admin/drivers/live'), []);
  const active = useLoad(() => api.get('/admin/orders'), []);
  useSocketEvent('order:update', () => { stats.reload(); active.reload(); });
  useSocketEvent('incident:new', () => stats.reload());
  useSocketEvent('incident:update', () => stats.reload());
  useSocketEvent('driver:location', (d) => live.setData((list) => {
    const l = (list || []).filter((x) => x.id !== d.driverId);
    if (d.status === 'offline' || d.lat == null) return l;
    const prev = (list || []).find((x) => x.id === d.driverId);
    return [...l, { ...(prev || { id: d.driverId, vehicleType: 'bike', name: `Driver #${d.driverId}` }), lat: d.lat, lng: d.lng, status: d.status }];
  }));
  const s = stats.data;
  const activeOrders = (active.data || []).filter((o) => ACTIVE.includes(o.status));
  return (
    <>
      <h1>Dashboard</h1>
      <ErrorBox error={stats.error} onRetry={stats.reload} />
      {s && (
        <div className="kpis">
          <Kpi label="Order hari ini" value={s.ordersToday} />
          <Kpi label="Order aktif" value={s.ordersActive} />
          <Kpi label="Insiden terbuka" value={s.incidentsOpen} warn={s.incidentsOpen > 0} to="/admin/incidents" />
          <Kpi label="Selesai hari ini" value={s.completedToday} />
          <Kpi label="GMV hari ini" value={rupiah(s.gmvToday)} />
          <Kpi label="Pendapatan platform" value={rupiah(s.revenueToday)} />
          <Kpi label="Driver online" value={`${s.driversOnline} / ${s.drivers}`} />
          <Kpi label="Driver menunggu verifikasi" value={s.driversPending} warn={s.driversPending > 0} />
          <Kpi label="Pelanggan" value={s.users} />
        </div>
      )}
      <div className="admin-grid">
        <div className="card">
          <h3>Peta driver aktif ({live.data?.length || 0})</h3>
          <MapView height={380} markers={(live.data || []).map((d) => ({ id: d.id, lat: d.lat, lng: d.lng, icon: d.vehicleType }))}
            fit={(live.data || []).length ? live.data : undefined} />
        </div>
        <div className="card">
          <h3>Order berjalan ({activeOrders.length})</h3>
          {activeOrders.length === 0 && <p className="muted">Tidak ada order berjalan.</p>}
          {activeOrders.map((o) => (
            <div key={o.id} className="kv"><span><b>{o.code}</b> {o.serviceName}<br /><small className="muted">{o.customer?.name} → {o.driver?.name || '—'}</small></span><span className="tag blue">{statusLabel(o)}</span></div>
          ))}
          {s?.byService?.length > 0 && (<><h3 className="mt">Per layanan (selesai)</h3>{s.byService.map((b) => <div key={b.service} className="kv"><span>{b.name}</span><span>{b.n} order • {rupiah(b.gmv)}</span></div>)}</>)}
        </div>
      </div>
    </>
  );
}

const Kpi = ({ label, value, warn, to }) => {
  const nav = useNavigate();
  return <div className={`kpi ${warn ? 'warn' : ''} ${to ? 'clickable' : ''}`} onClick={to ? () => nav(to) : undefined}><small>{label}</small><b>{value}</b></div>;
};

function Orders() {
  const { api } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const list = useLoad(() => api.get(`/admin/orders${status ? `?status=${status}` : ''}`), [status]);
  useSocketEvent('order:update', () => list.reload());
  const cancel = async (o) => {
    if (!window.confirm(`Batalkan ${o.code}? Dana ProjekPay pelanggan akan dikembalikan.`)) return;
    try { await api.post(`/admin/orders/${o.id}/cancel`); toast('Dibatalkan'); list.reload(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <>
      <div className="row between"><h1>Pesanan</h1>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Semua status</option>
          {['searching', 'accepted', 'arrived', 'on_trip', 'completed', 'cancelled', 'no_driver'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <ErrorBox error={list.error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Kode</th><th>Waktu</th><th>Layanan</th><th>Pelanggan</th><th>Driver</th><th>Rute</th><th>Total</th><th>Bayar</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(list.data || []).map((o) => (
              <tr key={o.id}>
                <td>{o.code}</td><td>{fmtDate(o.createdAt)}</td><td>{o.serviceName}</td><td>{o.customer?.name}</td><td>{o.driver?.name || '—'}</td>
                <td className="small">{o.pickup ? `${o.pickup.name} → ${o.destination?.name}` : o.items.map((i) => i.name).join(', ')}</td>
                <td>{rupiah(o.total)}</td><td>{o.paymentMethod === 'wallet' ? 'ProjekPay' : 'Tunai'}</td>
                <td><span className={`tag ${o.status === 'completed' ? 'green' : ACTIVE.includes(o.status) ? 'blue' : 'red'}`}>{statusLabel(o)}</span></td>
                <td>{['searching', 'accepted', 'arrived'].includes(o.status) && <button className="link danger" onClick={() => cancel(o)}>Batalkan</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.length === 0 && <p className="muted pad">Tidak ada data.</p>}
      </div>
    </>
  );
}

function Users({ role }) {
  const { api } = useSession();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [docsFor, setDocsFor] = useState(null);
  const list = useLoad(() => api.get(`/admin/users?role=${role}&q=${encodeURIComponent(q)}`), [role, q]);
  const patch = async (u, body) => { try { await api.patch(`/admin/users/${u.id}`, body); list.reload(); toast('Tersimpan'); } catch (e) { toast(e.message, 'error'); } };
  return (
    <>
      <div className="row between"><h1>{role === 'driver' ? 'Driver' : 'Pelanggan'}</h1><input placeholder="Cari nama / HP" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Nama</th><th>HP</th>{role === 'driver' && <><th>Kendaraan</th><th>Status</th><th>Rating</th><th>Verifikasi</th></>}<th>Saldo</th><th>Akun</th></tr></thead>
          <tbody>
            {(list.data || []).map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td><td>{u.phone}</td>
                {role === 'driver' && u.driver && <>
                  <td>{u.driver.vehicleType === 'bike' ? '🛵' : '🚗'} {u.driver.vehicleName} • {u.driver.plate}</td>
                  <td><span className={`tag ${u.driver.status === 'offline' ? '' : u.driver.status === 'busy' ? 'blue' : 'green'}`}>{u.driver.status}</span></td>
                  <td>⭐ {u.driver.rating} ({u.driver.ratingCount})</td>
                  <td>{u.driver.approved ? <button className="link" onClick={() => patch(u, { approved: false })}>Cabut</button> : <Button className="sm" onClick={() => patch(u, { approved: true })}>Setujui</Button>}
                    <button className="link small" onClick={() => setDocsFor(docsFor === u.id ? null : u.id)}>Dokumen</button>
                    {docsFor === u.id && <DriverDocs userId={u.id} />}</td>
                </>}
                <td className={u.balance < 0 ? 'red' : ''}>{rupiah(u.balance)}</td>
                <td><button className={`link ${u.isActive ? 'danger' : ''}`} onClick={() => patch(u, { isActive: !u.isActive })}>{u.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Promos() {
  const { api } = useSession();
  const toast = useToast();
  const list = useLoad(() => api.get('/admin/promos'), []);
  const empty = { code: '', title: '', description: '', type: 'flat', value: '', maxDiscount: '', minSpend: '', service: '', quota: '' };
  const [f, setF] = useState(empty);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const create = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
    try { await api.post('/admin/promos', body); setF(empty); list.reload(); toast('Promo dibuat'); } catch (e2) { toast(e2.message, 'error'); }
  };
  const toggle = async (p) => { try { await api.patch(`/admin/promos/${p.code}`, { active: !p.active }); list.reload(); } catch (e) { toast(e.message, 'error'); } };
  return (
    <>
      <h1>Promo</h1>
      <form className="card promo-form" onSubmit={create}>
        <input placeholder="KODE" value={f.code} onChange={set('code')} required />
        <input placeholder="Judul" value={f.title} onChange={set('title')} required />
        <input placeholder="Deskripsi" value={f.description} onChange={set('description')} />
        <select value={f.type} onChange={set('type')}><option value="flat">Potongan (Rp)</option><option value="percent">Persen (%)</option></select>
        <input type="number" placeholder="Nilai" value={f.value} onChange={set('value')} required />
        <input type="number" placeholder="Maks diskon" value={f.maxDiscount} onChange={set('maxDiscount')} />
        <input type="number" placeholder="Min. transaksi" value={f.minSpend} onChange={set('minSpend')} />
        <select value={f.service} onChange={set('service')}><option value="">Semua layanan</option>{['ride', 'car', 'food', 'send', 'mart', 'box'].map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <input type="number" placeholder="Kuota" value={f.quota} onChange={set('quota')} />
        <Button>Tambah</Button>
      </form>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Kode</th><th>Judul</th><th>Nilai</th><th>Layanan</th><th>Terpakai</th><th>Status</th></tr></thead>
          <tbody>{(list.data || []).map((p) => (
            <tr key={p.code}><td><b>{p.code}</b></td><td>{p.title}</td><td>{p.type === 'flat' ? rupiah(p.value) : `${p.value}%`}{p.max_discount ? ` (maks ${rupiah(p.max_discount)})` : ''}</td>
              <td>{p.service || 'Semua'}</td><td>{p.used}{p.quota ? ` / ${p.quota}` : ''}</td>
              <td><button className={`link ${p.active ? '' : 'danger'}`} onClick={() => toggle(p)}>{p.active ? 'Aktif' : 'Nonaktif'}</button></td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function Merchants() {
  const { api } = useSession();
  const toast = useToast();
  const list = useLoad(() => api.get('/admin/merchants'), []);
  const empty = { name: '', category: 'food', tags: '', address: '', lat: '-6.2', lng: '106.84', image: '🍽️' };
  const [f, setF] = useState(empty);
  const [open, setOpen] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const create = async (e) => {
    e.preventDefault();
    try { await api.post('/admin/merchants', { ...f, lat: Number(f.lat), lng: Number(f.lng) }); setF(empty); list.reload(); toast('Merchant ditambahkan'); }
    catch (e2) { toast(e2.message, 'error'); }
  };
  const toggle = async (m) => { try { await api.patch(`/admin/merchants/${m.id}`, { isOpen: !m.is_open }); list.reload(); } catch (e) { toast(e.message, 'error'); } };
  return (
    <>
      <h1>Merchant</h1>
      <form className="card promo-form" onSubmit={create}>
        <input placeholder="Nama merchant" value={f.name} onChange={set('name')} required />
        <select value={f.category} onChange={set('category')}><option value="food">ProjekFood</option><option value="mart">ProjekMart</option></select>
        <input placeholder="Tag (pisah koma)" value={f.tags} onChange={set('tags')} />
        <input placeholder="Alamat" value={f.address} onChange={set('address')} required />
        <input placeholder="Latitude" value={f.lat} onChange={set('lat')} required />
        <input placeholder="Longitude" value={f.lng} onChange={set('lng')} required />
        <input placeholder="Ikon (emoji)" value={f.image} onChange={set('image')} />
        <Button>Tambah merchant</Button>
      </form>
      <div className="table-wrap">
        <table>
          <thead><tr><th /><th>Nama</th><th>Kategori</th><th>Alamat</th><th>Rating</th><th>Status</th><th /></tr></thead>
          <tbody>{(list.data || []).map((m) => (
            <MerchantRow key={m.id} m={m} open={open === m.id} onOpen={() => setOpen(open === m.id ? null : m.id)} onToggle={() => toggle(m)} />
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function MerchantRow({ m, open, onOpen, onToggle }) {
  return (
    <>
      <tr>
        <td>{m.image}</td><td>{m.name}</td><td>{m.category === 'food' ? 'ProjekFood' : 'ProjekMart'}</td><td>{m.address}</td><td>⭐ {m.rating}</td>
        <td><button className={`link ${m.is_open ? '' : 'danger'}`} onClick={onToggle}>{m.is_open ? 'Buka' : 'Tutup'}</button></td>
        <td><button className="link" onClick={onOpen}>{open ? 'Tutup produk' : 'Kelola produk'}</button></td>
      </tr>
      {open && <tr><td colSpan={7} className="products-cell"><Products merchantId={m.id} /></td></tr>}
    </>
  );
}

function Products({ merchantId }) {
  const { api } = useSession();
  const toast = useToast();
  const list = useLoad(() => api.get(`/admin/merchants/${merchantId}/products`), [merchantId]);
  const empty = { name: '', description: '', price: '', image: '🍱' };
  const [f, setF] = useState(empty);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const add = async (e) => {
    e.preventDefault();
    try { await api.post(`/admin/merchants/${merchantId}/products`, { ...f, price: Number(f.price) }); setF(empty); list.reload(); toast('Produk ditambahkan'); }
    catch (e2) { toast(e2.message, 'error'); }
  };
  const patch = async (p, body) => { try { await api.patch(`/admin/products/${p.id}`, body); list.reload(); } catch (e) { toast(e.message, 'error'); } };
  return (
    <div className="products-admin">
      {(list.data || []).map((p) => (
        <div key={p.id} className="product-admin-row">
          <span>{p.image}</span>
          <span className="grow"><b>{p.name}</b><small className="muted">{p.description}</small></span>
          <input type="number" defaultValue={p.price} min={500} onBlur={(e) => Number(e.target.value) !== p.price && patch(p, { price: Number(e.target.value) })} aria-label="Harga" />
          <button className={`link ${p.is_available ? '' : 'danger'}`} onClick={() => patch(p, { isAvailable: !p.is_available })}>{p.is_available ? 'Tersedia' : 'Habis'}</button>
        </div>
      ))}
      {list.data?.length === 0 && <p className="muted">Belum ada produk.</p>}
      <form className="product-admin-row" onSubmit={add}>
        <input className="emoji" value={f.image} onChange={set('image')} aria-label="Ikon" />
        <input placeholder="Nama produk" value={f.name} onChange={set('name')} required />
        <input placeholder="Deskripsi" value={f.description} onChange={set('description')} />
        <input type="number" placeholder="Harga" value={f.price} onChange={set('price')} required min={500} />
        <Button className="sm">Tambah</Button>
      </form>
    </div>
  );
}
