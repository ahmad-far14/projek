import { useState } from 'react';
import { useSession, useToast, useLoad, useSocketEvent } from '../lib/session.jsx';
import { rupiah, fmtDate } from '../lib/format.js';
import { Header, Button, Sheet, Field, Spinner, ErrorBox } from '../components/ui.jsx';

const STATUS = { pending: ['Diproses', 'amber'], paid: ['Terkirim', 'green'], rejected: ['Ditolak', 'red'] };
const sqlDate = (s) => new Date(s.replace(' ', 'T') + 'Z');

/** Tarik saldo: save a bank / e-wallet account and withdraw earnings to it. */
export default function DriverPayout() {
  const { api, refreshUser } = useSession();
  const toast = useToast();
  const d = useLoad(() => api.get('/payout'), []);
  const [edit, setEdit] = useState(false);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  useSocketEvent('withdrawal:update', () => { d.reload(); refreshUser().catch(() => {}); });
  useSocketEvent('wallet:update', () => d.reload());

  if (d.error) return <div className="page"><Header title="Tarik saldo" /><ErrorBox error={d.error} onRetry={d.reload} /></div>;
  if (!d.data) return <div className="page"><Header title="Tarik saldo" /><Spinner /></div>;
  const s = d.data;
  const max = Math.max(0, s.balance - s.fee);
  const n = Number(amount) || 0;
  const locked = s.account?.lockedUntil && sqlDate(s.account.lockedUntil) > new Date();
  const problem = !s.account ? 'Simpan rekening pencairan dulu'
    : s.pending ? 'Masih ada penarikan yang sedang diproses'
    : locked ? `Rekening baru diubah. Penarikan bisa dilakukan setelah ${sqlDate(s.account.lockedUntil).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}.`
    : max < s.minAmount ? `Saldo minimal untuk tarik ${rupiah(s.minAmount + s.fee)}`
    : null;

  const withdraw = async (e) => {
    e.preventDefault();
    if (!window.confirm(`Tarik ${rupiah(n)} ke ${s.account.providerName} ${s.account.accountNo} a.n. ${s.account.holderName}?`)) return;
    setBusy(true);
    try {
      await api.post('/payout/withdraw', { amount: n });
      toast('Permintaan tarik saldo dikirim. Dana diproses admin.', 'success');
      setAmount(''); d.reload(); refreshUser().catch(() => {});
    } catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="page">
      <Header title="Tarik saldo" />
      <div className="pad grid-gap">
        <div className="wallet-hero"><small>Saldo dompet</small><h2>{rupiah(s.balance)}</h2></div>

        <div className="card">
          <div className="row between"><b>Rekening pencairan</b><button className="link small" onClick={() => setEdit(true)}>{s.account ? 'Ubah' : 'Tambah'}</button></div>
          {s.account ? (
            <div className="payout-account mt">
              <span className="bank-ic">{s.account.provider.slice(0, 4)}</span>
              <span className="grow"><b>{s.account.providerName} • {s.account.accountNo}</b><br /><small className="muted">a.n. {s.account.holderName}</small></span>
            </div>
          ) : <p className="muted small">Belum ada. Tambahkan rekening bank atau e-wallet atas namamu sendiri.</p>}
        </div>

        <form className="card" onSubmit={withdraw}>
          <b>Tarik ke rekening</b>
          <Field label="Nominal (Rp)" hint={`Minimal ${rupiah(s.minAmount)} • bisa ditarik ${rupiah(max)}${s.fee ? ` • biaya ${rupiah(s.fee)}` : ' • tanpa biaya'}`}>
            <input type="number" inputMode="numeric" min={s.minAmount} max={max} step={1000} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!!problem} required />
          </Field>
          {!problem && (
            <div className="amount-chips">
              {[50000, 100000, 200000].filter((v) => v <= max).map((v) => <button type="button" key={v} onClick={() => setAmount(String(v))}>{rupiah(v)}</button>)}
              <button type="button" onClick={() => setAmount(String(Math.floor(max / 1000) * 1000))}>Semua</button>
            </div>
          )}
          {problem && <p className="warn small">{problem}</p>}
          {n > 0 && !problem && <p className="small muted">Saldo terpotong {rupiah(n + s.fee)}. Dana dikirim admin, biasanya di hari kerja yang sama.</p>}
          <Button className="block mt" loading={busy} disabled={!!problem || n < s.minAmount || n > max}>Tarik {n ? rupiah(n) : 'saldo'}</Button>
        </form>

        <p className="section-label">Riwayat penarikan</p>
        {s.history.length === 0 && <p className="muted small">Belum ada penarikan.</p>}
        {s.history.length > 0 && (
          <div className="card">
            {s.history.map((w) => (
              <div key={w.id} className="wd-row">
                <span className="grow"><b>{rupiah(w.amount)}</b><br />
                  <small className="muted">{w.providerName} {w.accountNo} • {fmtDate(w.createdAt)}</small>
                  {w.status === 'rejected' && w.note && <><br /><small className="red">{w.note}</small></>}
                  {w.status === 'paid' && w.transferRef && <><br /><small className="muted">Ref. {w.transferRef}</small></>}
                </span>
                <span className={`tag ${STATUS[w.status][1]}`}>{STATUS[w.status][0]}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <AccountSheet open={edit} onClose={() => setEdit(false)} state={s} onSaved={(v) => { d.setData(v); setEdit(false); }} />
    </div>
  );
}

function AccountSheet({ open, onClose, state, onSaved }) {
  const { api } = useSession();
  const toast = useToast();
  const [f, setF] = useState({ kind: 'bank', provider: 'BCA', accountNo: '', holderName: '', password: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const providers = state.providers[f.kind];
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { onSaved(await api.put('/payout/account', f)); setF({ ...f, password: '' }); }
    catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Rekening pencairan">
      <form onSubmit={save}>
        <div className="seg">
          {[['bank', 'Bank'], ['ewallet', 'E-wallet']].map(([k, l]) => (
            <button type="button" key={k} className={f.kind === k ? 'on' : ''} onClick={() => setF({ ...f, kind: k, provider: Object.keys(state.providers[k])[0] })}>{l}</button>
          ))}
        </div>
        <Field label={f.kind === 'bank' ? 'Bank' : 'E-wallet'}>
          <select value={f.provider} onChange={set('provider')}>{Object.entries(providers).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label={f.kind === 'bank' ? 'Nomor rekening' : 'Nomor HP terdaftar'}><input inputMode="numeric" value={f.accountNo} onChange={set('accountNo')} required placeholder={f.kind === 'bank' ? '1234567890' : '0812xxxxxxxx'} /></Field>
        <Field label="Nama pemilik (sesuai buku tabungan / akun)"><input value={f.holderName} onChange={set('holderName')} required minLength={3} maxLength={80} /></Field>
        <Field label="Kata sandi akun" hint="Untuk keamanan, perubahan rekening butuh kata sandi"><input type="password" value={f.password} onChange={set('password')} required autoComplete="current-password" /></Field>
        {state.account && <p className="small muted">Setelah rekening diubah, penarikan baru bisa dilakukan beberapa saat kemudian.</p>}
        <Button className="block mt" loading={busy}>Simpan rekening</Button>
      </form>
    </Sheet>
  );
}
