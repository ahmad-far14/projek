import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession, useLoad, useToast } from '../lib/session.jsx';
import { rupiah } from '../lib/format.js';
import { Header, Button, Field, Sheet, Spinner } from '../components/ui.jsx';

function useBalance() {
  const { user, refreshUser } = useSession();
  useEffect(() => { refreshUser().catch(() => {}); }, [refreshUser]);
  return user?.balance ?? 0;
}

function Confirm({ open, onClose, title, rows, total, onPay, busy, balance }) {
  const nav = useNavigate();
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {rows.map(([k, v]) => <div key={k} className="kv"><span className="muted">{k}</span><b>{v}</b></div>)}
      <div className="kv total"><span>Total</span><span>{rupiah(total)}</span></div>
      <p className="small muted">Dibayar dengan ProjekPay (saldo {rupiah(balance)})</p>
      {total > balance
        ? <Button className="block" onClick={() => nav('/pay?tab=topup')}>Saldo kurang – Top Up</Button>
        : <Button className="block" loading={busy} onClick={onPay}>Bayar {rupiah(total)}</Button>}
    </Sheet>
  );
}

export function Pulsa() {
  const { api } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const balance = useBalance();
  const { user } = useSession();
  const [phone, setPhone] = useState(user?.phone || '');
  const [tab, setTab] = useState('pulsa');
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const valid = /^(\+?62|0)8\d{8,11}$/.test(phone.replace(/[\s-]/g, ''));
  const prods = useLoad(() => api.get(`/digital/pulsa/products${valid ? `?phone=${encodeURIComponent(phone)}` : ''}`), [valid ? phone : '']);
  const pay = async () => {
    setBusy(true);
    try { const o = await api.post('/digital/pulsa', { phone, productId: sel.id }); nav(`/order/${o.id}`, { replace: true }); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="page">
      <Header title="ProjekPulsa" />
      <div className="pad">
        <Field label="Nomor HP" hint={valid ? (prods.data?.operator ? `Operator: ${prods.data.operator}` : 'Operator tidak dikenali') : 'Masukkan nomor 08xxxxxxxxxx'}>
          <input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
      </div>
      <div className="tabs">
        <button className={tab === 'pulsa' ? 'on' : ''} onClick={() => setTab('pulsa')}>Pulsa</button>
        <button className={tab === 'data' ? 'on' : ''} onClick={() => setTab('data')}>Paket Data</button>
      </div>
      {!prods.data ? <Spinner /> : (
        <div className="grid2 pad">
          {prods.data[tab].map((p) => (
            <button key={p.id} className="product-card" disabled={!valid || !prods.data.operator} onClick={() => setSel(p)}>
              <b>{p.name}</b><span className="green">{rupiah(p.price)}</span>
            </button>
          ))}
        </div>
      )}
      <Confirm open={!!sel} onClose={() => setSel(null)} title="Konfirmasi" busy={busy} balance={balance} onPay={pay}
        rows={sel ? [['Nomor', phone], ['Operator', prods.data?.operator], ['Produk', sel.name]] : []} total={sel?.price || 0} />
    </div>
  );
}

export function Tagihan() {
  const { api } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const balance = useBalance();
  const types = useLoad(() => api.get('/digital/tagihan/types'), []);
  const [type, setType] = useState('pln');
  const [number, setNumber] = useState('');
  const [bill, setBill] = useState(null);
  const [busy, setBusy] = useState(false);
  const inquiry = async (e) => {
    e.preventDefault(); setBusy(true);
    try { setBill(await api.post('/digital/tagihan/inquiry', { type, number })); } catch (e2) { toast(e2.message, 'error'); } finally { setBusy(false); }
  };
  const pay = async () => {
    setBusy(true);
    try { const o = await api.post('/digital/tagihan/pay', { type, number }); nav(`/order/${o.id}`, { replace: true }); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="page">
      <Header title="ProjekTagihan" />
      <form className="pad" onSubmit={inquiry}>
        <p className="section-label">Jenis tagihan</p>
        <div className="grid2">{(types.data || []).map((t) => <button type="button" key={t.key} className={`choice ${type === t.key ? 'on' : ''}`} onClick={() => { setType(t.key); setBill(null); }}>{t.name}</button>)}</div>
        <Field label="Nomor pelanggan / ID"><input inputMode="numeric" value={number} onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '')); setBill(null); }} placeholder="cth. 512345678901" required /></Field>
        <Button className="block" loading={busy && !bill}>Cek Tagihan</Button>
        <p className="muted small mt">Mode demo: data tagihan disimulasikan.</p>
      </form>
      {bill && (
        <div className="card">
          <div className="kv"><span className="muted">Nama</span><b>{bill.customerName}</b></div>
          <div className="kv"><span className="muted">Periode</span><b>{bill.period}</b></div>
          <div className="kv"><span className="muted">Tagihan</span><b>{rupiah(bill.amount)}</b></div>
          <div className="kv"><span className="muted">Biaya admin</span><b>{rupiah(bill.adminFee)}</b></div>
          <div className="kv total"><span>Total</span><span>{rupiah(bill.total)}</span></div>
          {bill.alreadyPaid ? <p className="green center">✓ Tagihan periode ini sudah lunas</p>
            : bill.total > balance ? <Button className="block" onClick={() => nav('/pay?tab=topup')}>Saldo kurang – Top Up</Button>
              : <Button className="block" loading={busy} onClick={pay}>Bayar dengan ProjekPay</Button>}
        </div>
      )}
    </div>
  );
}

export function Tiket() {
  const { api } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const balance = useBalance();
  const events = useLoad(() => api.get('/digital/tiket/events'), []);
  const [sel, setSel] = useState(null);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const pay = async () => {
    setBusy(true);
    try { const o = await api.post('/digital/tiket', { eventId: sel.id, qty }); nav(`/order/${o.id}`, { replace: true }); }
    catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="page">
      <Header title="ProjekTiket" />
      {!events.data ? <Spinner /> : events.data.map((e) => (
        <button key={e.id} className="merchant-row" onClick={() => { setSel(e); setQty(1); }}>
          <span className="merchant-img">{e.image}</span>
          <span className="grow"><b>{e.name}</b><small className="muted">{e.venue}</small><small className="muted">{new Date(e.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</small></span>
          <b className="green">{rupiah(e.price)}</b>
        </button>
      ))}
      <Sheet open={!!sel} onClose={() => setSel(null)} title={sel?.name}>
        <p className="muted">{sel?.venue}</p>
        <div className="row between mt"><span>Jumlah tiket</span>
          <div className="qty"><button onClick={() => setQty(Math.max(1, qty - 1))}>−</button><span>{qty}</span><button onClick={() => setQty(Math.min(10, qty + 1))}>+</button></div>
        </div>
        <div className="kv total"><span>Total</span><span>{rupiah((sel?.price || 0) * qty)}</span></div>
        {(sel?.price || 0) * qty > balance ? <Button className="block" onClick={() => nav('/pay?tab=topup')}>Saldo kurang – Top Up</Button>
          : <Button className="block" loading={busy} onClick={pay}>Beli dengan ProjekPay</Button>}
      </Sheet>
    </div>
  );
}
