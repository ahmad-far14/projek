import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession, useToast } from '../lib/session.jsx';
import Icon from '../components/Icon.jsx';
import { Header, Avatar, Button, Sheet, Field } from '../components/ui.jsx';
import { BottomNav } from './CustomerApp.jsx';

export default function Account() {
  const { api, user, setUser, logout } = useSession();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [pw, setPw] = useState(false);
  const [sos, setSos] = useState(false);
  const [ec, setEc] = useState({ emergencyName: '', emergencyPhone: '' });
  const [f, setF] = useState({ name: user?.name || '', email: user?.email || '' });
  const [p, setP] = useState({ oldPassword: '', newPassword: '' });
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { const r = await api.patch('/auth/me', { name: f.name, email: f.email || undefined }); setUser(r.user); setEdit(false); toast('Profil disimpan', 'success'); }
    catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };
  const saveEc = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api.patch('/auth/me', { name: user.name, email: user.email || undefined, emergencyName: ec.emergencyName, emergencyPhone: ec.emergencyPhone });
      setUser(r.user); setSos(false); toast(ec.emergencyPhone ? 'Kontak darurat disimpan' : 'Kontak darurat dihapus', 'success');
    } catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };
  const changePw = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await api.post('/auth/change-password', p); setPw(false); setP({ oldPassword: '', newPassword: '' }); toast('Kata sandi diubah', 'success'); }
    catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="page with-nav">
      <Header title="Akun" back={false} />
      <div className="profile">
        <Avatar name={user?.name} size={72} />
        <div><h2>{user?.name}</h2><p className="muted">{user?.phone}</p>{user?.email && <p className="muted small">{user.email}</p>}</div>
      </div>
      <div className="menu-list">
        <button onClick={() => { setF({ name: user?.name || '', email: user?.email || '' }); setEdit(true); }}><Icon name="edit" /> Ubah profil <Icon name="chevron" size={18} /></button>
        <button onClick={() => setPw(true)}><Icon name="power" /> Ubah kata sandi <Icon name="chevron" size={18} /></button>
        <button onClick={() => { setEc({ emergencyName: user?.emergencyContact?.name || '', emergencyPhone: user?.emergencyContact?.phone || '' }); setSos(true); }}>
          <Icon name="shield" /> Kontak darurat {!user?.emergencyContact && <span className="tag red">Belum diisi</span>}<Icon name="chevron" size={18} />
        </button>
        <Link to="/laporan"><Icon name="file" /> Laporan keamanan <Icon name="chevron" size={18} /></Link>
        <Link to="/pesanan"><Icon name="receipt" /> Riwayat pesanan <Icon name="chevron" size={18} /></Link>
        <Link to="/pay?tab=riwayat"><Icon name="wallet" /> Riwayat ProjekPay <Icon name="chevron" size={18} /></Link>
        <a href="/driver"><Icon name="car" /> Daftar jadi Driver Projek <Icon name="chevron" size={18} /></a>
        <button className="danger" onClick={logout}><Icon name="logout" /> Keluar</button>
      </div>
      <p className="muted small center">Projek v1.0</p>
      <Sheet open={edit} onClose={() => setEdit(false)} title="Ubah profil">
        <form onSubmit={save}>
          <Field label="Nama"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
          <Field label="Email (opsional)"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Button className="block" loading={busy}>Simpan</Button>
        </form>
      </Sheet>
      <Sheet open={sos} onClose={() => setSos(false)} title="Kontak darurat">
        <form onSubmit={saveEc}>
          <p className="muted small">Orang ini akan menerima SMS/WhatsApp berisi lokasimu jika kamu menekan SOS, mengalami kecelakaan, atau tidak merespons cek keamanan.</p>
          <Field label="Nama"><input value={ec.emergencyName} onChange={(e) => setEc({ ...ec, emergencyName: e.target.value })} required={!!ec.emergencyPhone} maxLength={60} placeholder="cth. Ibu" /></Field>
          <Field label="Nomor HP"><input inputMode="tel" value={ec.emergencyPhone} onChange={(e) => setEc({ ...ec, emergencyPhone: e.target.value })} placeholder="08xxxxxxxxxx" /></Field>
          <Button className="block" loading={busy}>Simpan</Button>
        </form>
      </Sheet>
      <Sheet open={pw} onClose={() => setPw(false)} title="Ubah kata sandi">
        <form onSubmit={changePw}>
          <Field label="Kata sandi lama"><input type="password" value={p.oldPassword} onChange={(e) => setP({ ...p, oldPassword: e.target.value })} required /></Field>
          <Field label="Kata sandi baru"><input type="password" value={p.newPassword} onChange={(e) => setP({ ...p, newPassword: e.target.value })} required minLength={6} /></Field>
          <Button className="block" loading={busy}>Simpan</Button>
        </form>
      </Sheet>
      <BottomNav />
    </div>
  );
}
