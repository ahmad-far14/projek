import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useSession, useToast } from '../lib/session.jsx';
import { Button, Field, Logo, BrandName, ErrorBox } from '../components/ui.jsx';
import { useOtp, OtpField } from '../components/Otp.jsx';
import DemoLogin from '../components/DemoLogin.jsx';

export function Login() {
  const { api, login } = useSession();
  const nav = useNavigate();
  const loc = useLocation();
  const [f, setF] = useState({ phone: '', password: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await api.post('/auth/login', { ...f, role: 'customer' });
      login(r.token, r.user);
      nav(loc.state?.from || '/', { replace: true });
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="auth-page">
      <div className="auth-hero"><Logo size={64} /><h1><BrandName /></h1><p>Masuk untuk mulai pesan</p></div>
      <form className="auth-form" onSubmit={submit}>
        <ErrorBox error={err} />
        <Field label="Nomor HP"><input inputMode="tel" autoComplete="tel" placeholder="08xxxxxxxxxx" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required /></Field>
        <Field label="Kata sandi"><input type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
        <p className="right small"><Link to="/lupa-sandi">Lupa kata sandi?</Link></p>
        <Button className="block" loading={busy}>Masuk</Button>
        <p className="center muted">Belum punya akun? <Link to="/register">Daftar</Link></p>
        <p className="center small muted">Kamu driver? <a href="/driver">Buka aplikasi Driver</a></p>
        <DemoLogin />
      </form>
    </div>
  );
}

export function Register() {
  const { api, login } = useSession();
  const nav = useNavigate();
  const otp = useOtp(api);
  const [f, setF] = useState({ name: '', phone: '', password: '', otp: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      if (!otp.sent) { await otp.send(f.phone, 'register'); return; }
      const r = await api.post('/auth/register', f);
      login(r.token, r.user);
      nav('/', { replace: true });
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="auth-page">
      <div className="auth-hero"><Logo size={64} /><h1>Daftar <BrandName /></h1><p>{otp.sent ? 'Verifikasi nomor HP' : 'Gratis, cuma butuh 1 menit'}</p></div>
      <form className="auth-form" onSubmit={submit}>
        <ErrorBox error={err} />
        {!otp.sent ? (
          <>
            <Field label="Nama lengkap"><input autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
            <Field label="Nomor HP"><input inputMode="tel" autoComplete="tel" placeholder="08xxxxxxxxxx" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required /></Field>
            <Field label="Kata sandi" hint="Minimal 6 karakter"><input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={6} /></Field>
            <Button className="block" loading={busy}>Kirim Kode Verifikasi</Button>
          </>
        ) : (
          <>
            <OtpField otp={otp} phone={f.phone} value={f.otp} onChange={(v) => setF({ ...f, otp: v })} onResend={() => otp.send(f.phone, 'register').catch(setErr)} />
            <Button className="block" loading={busy} disabled={f.otp.length !== 6}>Verifikasi & Daftar</Button>
            <p className="center small"><button type="button" className="link" onClick={() => { otp.reset(); setF({ ...f, otp: '' }); }}>Ubah data</button></p>
          </>
        )}
        <p className="center muted">Sudah punya akun? <Link to="/login">Masuk</Link></p>
      </form>
    </div>
  );
}

export function ForgotPassword({ backTo = '/login' }) {
  const { api } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const otp = useOtp(api);
  const [f, setF] = useState({ phone: '', otp: '', newPassword: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      if (!otp.sent) { await otp.send(f.phone, 'reset'); return; }
      await api.post('/auth/reset-password', f);
      toast('Kata sandi berhasil diubah. Silakan masuk.', 'success');
      nav(backTo, { replace: true });
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="auth-page">
      <div className="auth-hero"><Logo size={64} /><h1>Lupa Kata Sandi</h1><p>Atur ulang lewat kode OTP</p></div>
      <form className="auth-form" onSubmit={submit}>
        <ErrorBox error={err} />
        {!otp.sent ? (
          <>
            <Field label="Nomor HP terdaftar"><input inputMode="tel" placeholder="08xxxxxxxxxx" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required /></Field>
            <Button className="block" loading={busy}>Kirim Kode</Button>
          </>
        ) : (
          <>
            <OtpField otp={otp} phone={f.phone} value={f.otp} onChange={(v) => setF({ ...f, otp: v })} onResend={() => otp.send(f.phone, 'reset').catch(setErr)} />
            <Field label="Kata sandi baru" hint="Minimal 6 karakter"><input type="password" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} required minLength={6} /></Field>
            <Button className="block" loading={busy} disabled={f.otp.length !== 6}>Simpan Kata Sandi</Button>
          </>
        )}
        <p className="center muted"><Link to={backTo}>Kembali ke halaman masuk</Link></p>
      </form>
    </div>
  );
}
