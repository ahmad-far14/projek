import { useEffect, useState } from 'react';
import { useSession, useLoad, useToast } from '../lib/session.jsx';
import { applyTheme, applySettings, getSettings } from '../lib/theme.js';
import { rupiah, fmtDate } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Button, Field, ErrorBox, Spinner } from '../components/ui.jsx';
import { resizeImage } from '../components/Safety.jsx';

const PRESET_NAMES = { projek: 'Hijau (bawaan)', laut: 'Biru laut', anggur: 'Ungu anggur', merah: 'Merah', senja: 'Oranye senja', toska: 'Toska', malam: 'Malam (gelap)' };
const RADIUS = [['sharp', 'Tegas'], ['normal', 'Normal'], ['round', 'Bulat']];
const FONTS = [['inter', 'Inter'], ['system', 'Sistem'], ['serif', 'Serif']];

function Seg({ value, options, onChange }) {
  return <div className="seg">{options.map(([v, l]) => <button key={v} type="button" className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

function useRootSettings() {
  const { api } = useSession();
  return useLoad(() => api.get('/root/settings'), []);
}

/** Root: brand name, logo and theme, with a live preview applied to this page while editing. */
export function ThemeSettings() {
  const { api } = useSession();
  const toast = useToast();
  const data = useRootSettings();
  const [brand, setBrand] = useState(null);
  const [theme, setTheme] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (data.data) { setBrand(data.data.settings.brand); setTheme(data.data.settings.theme); } }, [data.data]);
  // Live preview on this page; leaving without saving restores the saved theme.
  useEffect(() => { if (theme) applyTheme(theme); }, [theme]);
  useEffect(() => () => applyTheme(getSettings().theme), []);

  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!brand || !theme) return <Spinner />;
  const presets = data.data.presets;
  const pick = (k) => setTheme({ ...theme, preset: k, ...presets[k], mode: presets[k].mode || 'light' });
  const saved = data.data.settings;
  const dirty = JSON.stringify(saved.theme) !== JSON.stringify(theme) || JSON.stringify(saved.brand) !== JSON.stringify(brand);

  const save = async () => {
    setBusy(true);
    try {
      await api.patch('/root/settings/brand', { name: brand.name, tagline: brand.tagline, logo: brand.logo });
      const r = await api.patch('/root/settings/theme', theme);
      applySettings({ ...getSettings(), brand: r.settings.brand, theme: r.settings.theme });
      data.setData((d) => ({ ...d, settings: r.settings }));
      toast('Tema disimpan dan langsung berlaku di semua aplikasi', 'success');
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const reset = async () => {
    if (!window.confirm('Kembalikan nama, logo, dan tema ke bawaan?')) return;
    setBusy(true);
    try {
      await api.del('/root/settings/brand');
      const r = await api.del('/root/settings/theme');
      applySettings({ ...getSettings(), brand: r.settings.brand, theme: r.settings.theme });
      data.setData((d) => ({ ...d, settings: r.settings }));
      setBrand(r.settings.brand); setTheme(r.settings.theme);
      toast('Dikembalikan ke bawaan', 'success');
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const onLogo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try { setBrand({ ...brand, logo: await resizeImage(file, 256, 'image/png') }); } catch (err) { toast(err.message, 'error'); }
  };

  return (
    <>
      <div className="row between"><h1>Tema & Brand</h1>
        <div className="row gap"><Button variant="ghost" className="sm" onClick={reset} disabled={busy}>Kembalikan bawaan</Button>
          <Button className="sm" loading={busy} disabled={!dirty} onClick={save}>Simpan & terapkan</Button></div>
      </div>
      <p className="muted small">Berlaku langsung untuk aplikasi pelanggan, driver, dan admin. Halaman ini menampilkan pratinjau sebelum disimpan.</p>
      <div className="settings-grid">
        <div className="grid-gap">
          <div className="card">
            <h3>Identitas</h3>
            <div className="form-grid">
              <Field label="Nama aplikasi"><input value={brand.name} maxLength={30} onChange={(e) => setBrand({ ...brand, name: e.target.value })} /></Field>
              <Field label="Slogan"><input value={brand.tagline} maxLength={60} onChange={(e) => setBrand({ ...brand, tagline: e.target.value })} /></Field>
            </div>
            <div className="row gap mt">
              {brand.logo ? <img src={brand.logo} width={56} height={56} alt="Logo" className="logo-img" /> : <span className="muted small">Logo bawaan</span>}
              <label className="btn btn-soft sm"><Icon name="camera" size={16} /> Unggah logo<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onLogo} /></label>
              {brand.logo && <button className="link danger" onClick={() => setBrand({ ...brand, logo: null })}>Hapus logo</button>}
            </div>
            <p className="muted small">PNG/JPG/WebP persegi, otomatis dikecilkan ke 256 px. Nama layanan (ProjekRide, ProjekPay, dll.) tidak ikut berubah.</p>
          </div>

          <div className="card">
            <h3>Tema siap pakai</h3>
            <div className="theme-grid">
              {Object.entries(presets).map(([k, p]) => (
                <button key={k} className={`theme-chip ${theme.preset === k ? 'on' : ''}`} onClick={() => pick(k)}>
                  <span className="sw"><i style={{ background: p.primary }} /><i style={{ background: p.accent }} /><i style={{ background: p.mode === 'dark' ? '#1a2027' : '#fff' }} /></span>
                  {PRESET_NAMES[k] || k}
                </button>
              ))}
            </div>
          </div>

          <div className="card">
            <h3>Atur sendiri</h3>
            <div className="form-grid">
              <Field label="Warna utama"><div className="color-row"><input type="color" value={theme.primary} onChange={(e) => setTheme({ ...theme, preset: 'custom', primary: e.target.value })} /><code>{theme.primary}</code></div></Field>
              <Field label="Warna aksen"><div className="color-row"><input type="color" value={theme.accent} onChange={(e) => setTheme({ ...theme, preset: 'custom', accent: e.target.value })} /><code>{theme.accent}</code></div></Field>
            </div>
            <Field label="Mode"><Seg value={theme.mode} options={[['light', '☀️ Terang'], ['dark', '🌙 Gelap']]} onChange={(v) => setTheme({ ...theme, preset: 'custom', mode: v })} /></Field>
            <Field label="Sudut tombol & kartu"><Seg value={theme.radius} options={RADIUS} onChange={(v) => setTheme({ ...theme, radius: v })} /></Field>
            <Field label="Huruf"><Seg value={theme.font} options={FONTS} onChange={(v) => setTheme({ ...theme, font: v })} /></Field>
          </div>
        </div>

        <div className="preview-phone" aria-label="Pratinjau">
          <div className="ph-head">{brand.logo ? <img src={brand.logo} width={26} height={26} alt="" className="logo-img" /> : '🛵'} {brand.name || '—'}</div>
          <div className="ph-card">
            <b>Halo, Rizky 👋</b>
            <small className="muted">{brand.tagline}</small>
            <div className="row gap"><span className="tag green">ProjekRide</span><span className="tag orange">Langganan</span></div>
            <Button className="block sm">Pesan sekarang</Button>
            <Button variant="soft" className="block sm">Lihat promo</Button>
          </div>
          <div className="pad small muted">Contoh tampilan aplikasi pelanggan</div>
        </div>
      </div>
    </>
  );
}

/** Root: tariffs per service, fees, and subscription options. */
export function PlatformSettings() {
  const { api } = useSession();
  const toast = useToast();
  const data = useRootSettings();
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => { if (data.data) setS(structuredClone(data.data.settings)); }, [data.data]);
  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!s) return <Spinner />;
  const meta = data.data.services;

  const save = async (section, body) => {
    setBusy(section);
    try {
      const r = await api.patch(`/root/settings/${section}`, body);
      data.setData((d) => ({ ...d, settings: r.settings }));
      applySettings({ ...getSettings(), services: Object.fromEntries(Object.entries(r.settings.services).map(([k, v]) => [k, v.enabled !== false])) });
      toast('Tersimpan', 'success');
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  const setSvc = (k, field, v) => setS({ ...s, services: { ...s.services, [k]: { ...s.services[k], [field]: v } } });
  const numIn = (v) => (v === '' ? '' : Number(v));

  return (
    <>
      <h1>Pengaturan Platform</h1>
      <div className="card">
        <div className="row between"><h3>Biaya & komisi</h3><Button className="sm" loading={busy === 'fees'} onClick={() => save('fees', s.fees)}>Simpan</Button></div>
        <div className="form-grid">
          <Field label="Komisi platform dari ongkos (%)" hint="Bagian driver = ongkos − komisi"><input type="number" min={0} max={50} value={s.fees.commissionPct} onChange={(e) => setS({ ...s, fees: { ...s.fees, commissionPct: numIn(e.target.value) } })} /></Field>
          <Field label="Biaya aplikasi per order (Rp)"><input type="number" min={0} max={20000} step={500} value={s.fees.appFee} onChange={(e) => setS({ ...s, fees: { ...s.fees, appFee: numIn(e.target.value) } })} /></Field>
          <Field label="Minimal tarik saldo driver (Rp)"><input type="number" min={10000} max={1000000} step={5000} value={s.fees.withdrawMin} onChange={(e) => setS({ ...s, fees: { ...s.fees, withdrawMin: numIn(e.target.value) } })} /></Field>
          <Field label="Biaya tarik saldo (Rp)" hint="0 = gratis untuk driver"><input type="number" min={0} max={10000} step={500} value={s.fees.withdrawFee} onChange={(e) => setS({ ...s, fees: { ...s.fees, withdrawFee: numIn(e.target.value) } })} /></Field>
        </div>
        <p className="muted small">Berlaku untuk pesanan baru. Pesanan dan antar-jemput yang sudah dibayar tetap memakai harga lama.</p>
      </div>

      <div className="card mt">
        <div className="row between"><h3>Layanan & tarif</h3><Button className="sm" loading={busy === 'services'} onClick={() => save('services', s.services)}>Simpan</Button></div>
        <div className="table-wrap tariff-table">
          <table>
            <thead><tr><th>Layanan</th><th>Aktif</th><th>Tarif dasar</th><th>Per km</th><th>Minimum</th></tr></thead>
            <tbody>{Object.entries(meta).map(([k, m]) => (
              <tr key={k}>
                <td><b>{m.name}</b><br /><small className="muted">{m.label}</small></td>
                <td><label className="switch"><input type="checkbox" checked={s.services[k]?.enabled !== false} onChange={(e) => setSvc(k, 'enabled', e.target.checked)} /></label></td>
                {m.kind === 'digital' ? <td colSpan={3} className="muted small">Harga sesuai produk</td> : <>
                  <td><input type="number" min={0} step={500} value={s.services[k].base} onChange={(e) => setSvc(k, 'base', numIn(e.target.value))} /></td>
                  <td><input type="number" min={0} step={100} value={s.services[k].perKm} onChange={(e) => setSvc(k, 'perKm', numIn(e.target.value))} /></td>
                  <td><input type="number" min={0} step={500} value={s.services[k].min} onChange={(e) => setSvc(k, 'min', numIn(e.target.value))} /></td>
                </>}
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="muted small">Ongkos = maks(minimum, dasar + per km × jarak), dibulatkan ke Rp500. Contoh 5 km ProjekRide: {rupiah(Math.ceil(Math.max(s.services.ride.min, s.services.ride.base + s.services.ride.perKm * 5) / 500) * 500)}.</p>
      </div>

      <div className="card mt">
        <div className="row between"><h3>Langganan</h3><Button className="sm" loading={busy === 'subscription'} onClick={() => save('subscription', s.subscription)}>Simpan</Button></div>
        <div className="grid-gap">
          <label className="switch"><input type="checkbox" checked={s.subscription.plansEnabled} onChange={(e) => setS({ ...s, subscription: { ...s.subscription, plansEnabled: e.target.checked } })} /> Paket hemat pelanggan</label>
          <label className="switch"><input type="checkbox" checked={!!s.subscription.driverPlansEnabled} onChange={(e) => setS({ ...s, subscription: { ...s.subscription, driverPlansEnabled: e.target.checked } })} /> Langganan driver (iuran, komisi rendah)</label>
          <label className="switch"><input type="checkbox" checked={s.subscription.commuteEnabled} onChange={(e) => setS({ ...s, subscription: { ...s.subscription, commuteEnabled: e.target.checked } })} /> Antar-jemput rutin</label>
        </div>
        <div className="form-grid mt">
          <Field label="Diskon antar-jemput (%)"><input type="number" min={0} max={50} value={s.subscription.commuteDiscountPct} onChange={(e) => setS({ ...s, subscription: { ...s.subscription, commuteDiscountPct: numIn(e.target.value) } })} /></Field>
          <Field label="Mulai cari driver (menit sebelum jemput)"><input type="number" min={10} max={60} value={s.subscription.commuteLeadMin} onChange={(e) => setS({ ...s, subscription: { ...s.subscription, commuteLeadMin: numIn(e.target.value) } })} /></Field>
          <Field label="Maks. lama langganan (minggu)"><input type="number" min={1} max={8} value={s.subscription.commuteMaxWeeks} onChange={(e) => setS({ ...s, subscription: { ...s.subscription, commuteMaxWeeks: numIn(e.target.value) } })} /></Field>
        </div>
        <p className="muted small">Paket hemat (harga, diskon, kuota) dibuat di menu Langganan.</p>
      </div>
    </>
  );
}

/** Root: admin & root accounts. */
export function AdminAccounts() {
  const { api, user } = useSession();
  const toast = useToast();
  const list = useLoad(() => api.get('/root/admins'), []);
  const empty = { name: '', phone: '', password: '', isRoot: false };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const create = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await api.post('/root/admins', f); setF(empty); list.reload(); toast('Akun admin dibuat', 'success'); }
    catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };
  const patch = async (a, body, msg) => {
    try { await api.patch(`/root/admins/${a.id}`, body); list.reload(); toast(msg || 'Tersimpan', 'success'); } catch (e) { toast(e.message, 'error'); }
  };
  const resetPw = (a) => {
    const pw = window.prompt(`Kata sandi baru untuk ${a.name} (min. 10 karakter):`);
    if (pw) patch(a, { password: pw }, 'Kata sandi diganti');
  };
  return (
    <>
      <h1>Admin & Root</h1>
      <p className="muted small"><b>Root</b> mengatur segalanya: tema, tarif, biaya, langganan, dan akun admin. <b>Admin</b> mengelola operasional harian (pesanan, insiden, driver, promo, langganan) tanpa akses ke menu root.</p>
      <form className="card promo-form" onSubmit={create}>
        <input placeholder="Nama" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <input placeholder="No. HP (08…)" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />
        <input type="password" placeholder="Kata sandi (min. 10)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={10} autoComplete="new-password" />
        <label className="switch"><input type="checkbox" checked={f.isRoot} onChange={(e) => setF({ ...f, isRoot: e.target.checked })} /> Jadikan root</label>
        <Button loading={busy}>Tambah admin</Button>
      </form>
      <ErrorBox error={list.error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Nama</th><th>HP</th><th>Peran</th><th>Status</th><th>Dibuat</th><th /></tr></thead>
          <tbody>{(list.data || []).map((a) => (
            <tr key={a.id}>
              <td>{a.name}{a.id === user.id && <span className="tag blue">kamu</span>}</td><td>{a.phone}</td>
              <td><span className={`tag ${a.isRoot ? 'orange' : ''}`}>{a.isRoot ? 'Root' : 'Admin'}</span></td>
              <td><span className={`tag ${a.isActive ? 'green' : 'red'}`}>{a.isActive ? 'Aktif' : 'Nonaktif'}</span></td>
              <td>{fmtDate(a.createdAt)}</td>
              <td>{a.id !== user.id && <div className="row gap">
                <button className="link" onClick={() => patch(a, { isRoot: !a.isRoot })}>{a.isRoot ? 'Jadikan admin' : 'Jadikan root'}</button>
                <button className="link" onClick={() => resetPw(a)}>Ganti sandi</button>
                <button className={`link ${a.isActive ? 'danger' : ''}`} onClick={() => patch(a, { isActive: !a.isActive })}>{a.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>
              </div>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

const ACTION_LABEL = {
  'settings.brand': 'Ubah nama/logo', 'settings.theme': 'Ubah tema', 'settings.fees': 'Ubah biaya & komisi', 'settings.services': 'Ubah layanan & tarif',
  'settings.subscription': 'Ubah pengaturan langganan', 'admin.create': 'Tambah admin', 'admin.update': 'Ubah admin', 'user.update': 'Ubah pengguna',
  'incident.compensate': 'Kompensasi insiden', 'plan.create': 'Buat paket', 'plan.update': 'Ubah paket', 'subscription.cancel': 'Hentikan langganan', 'commute.cancel': 'Hentikan antar-jemput',
};

export function AuditLog() {
  const { api } = useSession();
  const list = useLoad(() => api.get('/root/audit'), []);
  return (
    <>
      <div className="row between"><h1>Log Aktivitas</h1><Button variant="ghost" className="sm" onClick={list.reload}>Muat ulang</Button></div>
      <p className="muted small">Catatan perubahan penting oleh root & admin.</p>
      <ErrorBox error={list.error} onRetry={list.reload} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Waktu</th><th>Oleh</th><th>Aksi</th><th>Detail</th></tr></thead>
          <tbody>{(list.data || []).map((a) => (
            <tr key={a.id}><td>{fmtDate(a.createdAt)}</td><td>{a.user || '—'}</td><td>{ACTION_LABEL[a.action] || ACTION_LABEL[a.action.replace(/\.reset$/, '')] && `${ACTION_LABEL[a.action.replace(/\.reset$/, '')]} (reset)` || a.action}</td>
              <td className="audit-detail">{a.detail}</td></tr>
          ))}</tbody>
        </table>
        {list.data?.length === 0 && <p className="muted pad">Belum ada aktivitas.</p>}
      </div>
    </>
  );
}
