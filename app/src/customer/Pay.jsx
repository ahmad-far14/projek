import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSession, useLoad, useToast, useSocketEvent } from '../lib/session.jsx';
import { rupiah, fmtDate, TX_LABEL } from '../lib/format.js';
import { Header, Button, Field, Spinner, Empty, ErrorBox } from '../components/ui.jsx';
import { BottomNav } from './CustomerApp.jsx';

const PRESETS = [20000, 50000, 100000, 200000, 500000, 1000000];
const METHODS = ['Virtual Account BCA', 'Virtual Account BRI', 'Virtual Account Mandiri', 'Minimarket'];

export function WalletHistory({ txs }) {
  if (!txs?.length) return <Empty icon="💳" title="Belum ada transaksi" />;
  return txs.map((t) => (
    <div key={t.id} className="tx-row">
      <span className={`tx-icon ${t.amount >= 0 ? 'in' : 'out'}`}>{t.amount >= 0 ? '↓' : '↑'}</span>
      <span className="grow"><b>{TX_LABEL[t.type] || t.type}</b><small className="muted">{t.description}</small><small className="muted">{fmtDate(t.createdAt)}</small></span>
      <b className={t.amount >= 0 ? 'green' : ''}>{t.amount >= 0 ? '+' : ''}{rupiah(t.amount)}</b>
    </div>
  ));
}

export default function Pay({ withNav = true }) {
  const { api, setUser, user } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'topup';
  const w = useLoad(() => api.get('/wallet'), []);
  const [amount, setAmount] = useState(50000);
  const [method, setMethod] = useState(METHODS[0]);
  const [tf, setTf] = useState({ phone: '', amount: '', note: '' });
  const [recipient, setRecipient] = useState(null);
  const [busy, setBusy] = useState(false);

  const setBalance = (balance) => { w.setData((d) => ({ ...d, balance })); if (user) setUser({ ...user, balance }); };
  useSocketEvent('wallet:update', (d) => { setBalance(d.balance); w.reload(); });

  useEffect(() => {
    setRecipient(null);
    if (!/^(\+?62|0)8\d{8,11}$/.test(tf.phone.replace(/[\s-]/g, ''))) return;
    const t = setTimeout(() => api.get(`/wallet/lookup?phone=${encodeURIComponent(tf.phone)}`).then((r) => setRecipient(r.name)).catch(() => setRecipient(false)), 300);
    return () => clearTimeout(t);
  }, [tf.phone, api]);

  const topup = async () => {
    setBusy(true);
    try {
      const r = await api.post('/wallet/topup', { amount, method });
      if (r.pending) {
        window.open(r.topup.redirectUrl, '_blank', 'noopener');
        toast('Selesaikan pembayaran di halaman Midtrans. Saldo masuk otomatis setelah dibayar.');
      } else { setBalance(r.balance); toast(`Top up ${rupiah(amount)} berhasil`, 'success'); }
      w.reload();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const check = async (t) => {
    try {
      const r = await api.post(`/wallet/topups/${encodeURIComponent(t.id)}/check`);
      setBalance(r.balance);
      toast(r.topup.status === 'paid' ? 'Pembayaran diterima, saldo sudah masuk' : r.topup.status === 'failed' ? 'Pembayaran gagal/kedaluwarsa' : 'Belum dibayar', r.topup.status === 'paid' ? 'success' : 'info');
      w.reload();
    } catch (e) { toast(e.message, 'error'); }
  };
  const gateway = w.data?.gateway;
  const transfer = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post('/wallet/transfer', { phone: tf.phone, amount: Number(tf.amount), note: tf.note || undefined });
      setBalance(r.balance); toast(`Berhasil bayar ${rupiah(Number(tf.amount))} ke ${r.recipient.name}`, 'success');
      setTf({ phone: '', amount: '', note: '' }); w.reload();
    } catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };

  return (
    <div className={`page ${withNav ? 'with-nav' : ''}`}>
      <Header title="ProjekPay" back={!withNav} />
      <div className="wallet-hero">
        <small>Saldo ProjekPay</small>
        <h2>{w.data ? rupiah(w.data.balance) : '…'}</h2>
      </div>
      <div className="tabs">
        {[['topup', 'Top Up'], ['bayar', 'Bayar'], ['riwayat', 'Riwayat']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setParams({ tab: k }, { replace: true })}>{l}</button>
        ))}
      </div>
      <ErrorBox error={w.error} onRetry={w.reload} />
      {tab === 'topup' && (
        <div className="pad">
          <p className="section-label">Pilih nominal</p>
          <div className="grid3">{PRESETS.map((p) => <button key={p} className={`choice ${amount === p ? 'on' : ''}`} onClick={() => setAmount(p)}>{rupiah(p)}</button>)}</div>
          <Field label="Atau masukkan nominal"><input type="number" inputMode="numeric" min={10000} step={1000} value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
          {gateway === 'midtrans' ? (
            <p className="muted small">Kamu akan diarahkan ke halaman pembayaran Midtrans (VA bank, QRIS, e-wallet, minimarket). Saldo masuk otomatis setelah pembayaran berhasil.</p>
          ) : (
            <>
              <p className="section-label">Metode</p>
              {METHODS.map((m) => <label key={m} className="radio-row"><input type="radio" checked={method === m} onChange={() => setMethod(m)} /> {m}</label>)}
              <p className="muted small">Mode simulasi: payment gateway belum dikonfigurasi, saldo langsung masuk.</p>
            </>
          )}
          <Button className="block" loading={busy} disabled={!(amount >= 10000)} onClick={topup}>Top Up {rupiah(amount || 0)}</Button>
          {w.data?.topups?.length > 0 && <p className="section-label">Menunggu pembayaran</p>}
          {w.data?.topups?.map((t) => (
            <div key={t.id} className="card pending-topup">
              <div className="grow"><b>{rupiah(t.amount)}</b><small className="muted">{t.id}</small></div>
              <a className="link" href={t.redirectUrl} target="_blank" rel="noopener noreferrer">Bayar</a>
              <button className="link" onClick={() => check(t)}>Cek status</button>
            </div>
          ))}
        </div>
      )}
      {tab === 'bayar' && (
        <form className="pad" onSubmit={transfer}>
          <Field label="Nomor HP tujuan" hint={recipient ? `✓ ${recipient}` : recipient === false ? 'Nomor belum terdaftar di Projek' : 'Kirim saldo ke sesama pengguna/driver Projek'}>
            <input inputMode="tel" placeholder="08xxxxxxxxxx" value={tf.phone} onChange={(e) => setTf({ ...tf, phone: e.target.value })} required />
          </Field>
          <Field label="Nominal"><input type="number" inputMode="numeric" min={1000} value={tf.amount} onChange={(e) => setTf({ ...tf, amount: e.target.value })} required /></Field>
          <Field label="Catatan (opsional)"><input value={tf.note} onChange={(e) => setTf({ ...tf, note: e.target.value })} maxLength={100} /></Field>
          <Button className="block" loading={busy} disabled={!recipient || !(Number(tf.amount) >= 1000)}>Bayar</Button>
        </form>
      )}
      {tab === 'riwayat' && (w.loading && !w.data ? <Spinner /> : <WalletHistory txs={w.data?.transactions} />)}
      {withNav && <BottomNav />}
    </div>
  );
}
