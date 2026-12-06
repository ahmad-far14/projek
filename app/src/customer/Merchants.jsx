import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useSession, useLoad, useToast } from '../lib/session.jsx';
import { rupiah } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Header, Button, Sheet, Spinner, ErrorBox, Field, Empty } from '../components/ui.jsx';
import PlacePicker from '../components/PlacePicker.jsx';
import { useAddress } from './CustomerApp.jsx';
import { PaymentPicker, PromoSheet } from './RideBooking.jsx';

export function MerchantList({ category }) {
  const { api } = useSession();
  const { address } = useAddress();
  const [q, setQ] = useState('');
  const list = useLoad(() => api.get(`/merchants?category=${category}&lat=${address.lat}&lng=${address.lng}&q=${encodeURIComponent(q)}`), [q, category]);
  const title = category === 'food' ? 'ProjekFood' : 'ProjekMart';
  return (
    <div className="page">
      <Header title={title} />
      <div className="pad-x">
        <div className="search-input"><Icon name="search" size={18} /><input placeholder={category === 'food' ? 'Cari makanan atau resto' : 'Cari toko atau barang'} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <p className="muted small"><Icon name="pin" size={14} /> Diantar ke <b>{address.name}</b></p>
      </div>
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data ? <Spinner /> : (list.data || []).map((m) => (
        <Link key={m.id} to={`/merchant/${m.id}`} className={`merchant-row ${m.isOpen ? '' : 'closed'}`}>
          <span className="merchant-img">{m.image}</span>
          <span className="grow">
            <b>{m.name}</b>
            <small className="muted">{m.tags}</small>
            <small>⭐ {m.rating} · {m.distanceKm} km {!m.isOpen && <span className="tag red">Tutup</span>}</small>
          </span>
        </Link>
      ))}
      {list.data?.length === 0 && <Empty icon="🔍" title="Tidak ditemukan" text="Coba kata kunci lain." />}
    </div>
  );
}

export function MerchantDetail() {
  const { id } = useParams();
  const { api, user, refreshUser } = useSession();
  const { address, setAddress } = useAddress();
  const toast = useToast();
  const nav = useNavigate();
  const m = useLoad(() => api.get(`/merchants/${id}?lat=${address.lat}&lng=${address.lng}`), [id]);
  const cartKey = `projek.cart.${id}`;
  const [cart, setCart] = useState(() => { try { return JSON.parse(sessionStorage.getItem(cartKey)) || {}; } catch { return {}; } });
  const [checkout, setCheckout] = useState(false);
  const [dest, setDest] = useState(address);
  const [picker, setPicker] = useState(false);
  const [quote, setQuote] = useState(null);
  const [quoteErr, setQuoteErr] = useState(null);
  const [promo, setPromo] = useState(null);
  const [promoOpen, setPromoOpen] = useState(false);
  const [payment, setPayment] = useState('wallet');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { sessionStorage.setItem(cartKey, JSON.stringify(cart)); }, [cart, cartKey]);
  const products = m.data?.products || [];
  const items = useMemo(() => Object.entries(cart).filter(([, q]) => q > 0).map(([pid, qty]) => ({ productId: Number(pid), qty })), [cart]);
  const count = items.reduce((s, i) => s + i.qty, 0);
  const subtotal = items.reduce((s, i) => s + (products.find((p) => p.id === i.productId)?.price || 0) * i.qty, 0);
  const service = m.data?.category;

  const change = (pid, d) => setCart((c) => ({ ...c, [pid]: Math.max(0, Math.min(50, (c[pid] || 0) + d)) }));

  useEffect(() => {
    if (!checkout || !items.length) return;
    let alive = true;
    setQuoteErr(null);
    api.post('/orders/estimate', { service, merchantId: Number(id), items, destination: dest, promoCode: promo || undefined })
      .then((r) => alive && setQuote(r[0]))
      .catch((e) => {
        if (!alive) return;
        if (promo) { toast(e.message, 'error'); setPromo(null); } else { setQuote(null); setQuoteErr(e.message); }
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkout, JSON.stringify(items), dest, promo]);

  useEffect(() => { if (checkout) refreshUser().catch(() => {}); }, [checkout, refreshUser]);

  const place = async () => {
    setBusy(true);
    try {
      const o = await api.post('/orders', { service, merchantId: Number(id), items, destination: dest, paymentMethod: payment, promoCode: promo || undefined, notes: notes || undefined });
      sessionStorage.removeItem(cartKey);
      setDest(dest); setAddress(dest);
      nav(`/order/${o.id}`, { replace: true });
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  if (m.loading && !m.data) return <div className="page"><Header title="" /><Spinner /></div>;
  if (m.error) return <div className="page"><Header title="" /><ErrorBox error={m.error} onRetry={m.reload} /></div>;
  const md = m.data;
  return (
    <div className="page">
      <Header title={md.name} />
      <div className="merchant-hero">
        <span className="merchant-img lg">{md.image}</span>
        <div><h2>{md.name}</h2><p className="muted small">{md.address}</p><p className="small">⭐ {md.rating} · {md.distanceKm} km · {md.isOpen ? <span className="green">Buka</span> : <span className="red">Tutup</span>}</p></div>
      </div>
      <div className="menu">
        {products.map((p) => (
          <div key={p.id} className={`menu-item ${p.isAvailable ? '' : 'closed'}`}>
            <span className="menu-img">{p.image}</span>
            <div className="grow"><b>{p.name}</b>{p.description && <small className="muted">{p.description}</small>}<b className="price">{rupiah(p.price)}</b></div>
            {!p.isAvailable ? <span className="tag">Habis</span> : cart[p.id] ? (
              <div className="qty">
                <button onClick={() => change(p.id, -1)} aria-label="Kurangi"><Icon name="minus" size={16} /></button>
                <span>{cart[p.id]}</span>
                <button onClick={() => change(p.id, 1)} aria-label="Tambah"><Icon name="plus" size={16} /></button>
              </div>
            ) : <Button variant="outline" className="sm" disabled={!md.isOpen} onClick={() => change(p.id, 1)}>Tambah</Button>}
          </div>
        ))}
      </div>
      {count > 0 && (
        <div className="sticky-cta">
          <Button className="block cart-btn" onClick={() => setCheckout(true)}><span>{count} item</span><span>{rupiah(subtotal)} · Checkout</span></Button>
        </div>
      )}

      <Sheet open={checkout} onClose={() => setCheckout(false)} title="Checkout" full>
        <button className="card loc-row" onClick={() => setPicker(true)}>
          <span className="dot red" /><span className="grow"><small className="muted">Antar ke</small><b>{dest.name}</b><small className="muted">{dest.address}</small></span><Icon name="chevron" size={18} />
        </button>
        <div className="card">
          {items.map((i) => { const p = products.find((x) => x.id === i.productId); return p && (
            <div key={i.productId} className="kv"><span>{i.qty}× {p.name}</span><span>{rupiah(p.price * i.qty)}</span></div>); })}
        </div>
        <Field label="Catatan (opsional)"><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="cth. Sambal dipisah" maxLength={250} /></Field>
        <button className="card promo-btn" onClick={() => setPromoOpen(true)}>
          <span className="promo-badge">%</span>
          <span className="grow">{promo ? <><b>Promo {promo}</b><small className="green">Hemat {rupiah(quote?.discount || 0)}</small></> : <b>Gunakan Promo</b>}</span>
          {promo ? <span className="link" onClick={(e) => { e.stopPropagation(); setPromo(null); }}>Hapus</span> : <Icon name="chevron" size={18} />}
        </button>
        {quoteErr && <p className="warn">{quoteErr}</p>}
        {quote && (
          <div className="card payment-detail">
            <div className="kv"><span>Harga makanan/barang</span><span>{rupiah(quote.itemsTotal)}</span></div>
            <div className="kv"><span>Ongkos kirim ({quote.distanceKm} km)</span><span>{rupiah(quote.fare)}</span></div>
            <div className="kv"><span>Biaya aplikasi</span><span>{rupiah(quote.appFee)}</span></div>
            {quote.discount > 0 && <div className="kv"><span>Diskon promo</span><span className="green">-{rupiah(quote.discount)}</span></div>}
            <div className="kv total"><span>Total</span><span>{rupiah(quote.total)}</span></div>
          </div>
        )}
        <PaymentPicker value={payment} onChange={setPayment} balance={user?.balance ?? 0} total={quote?.total ?? 0} />
        <Button className="block mt" disabled={!quote || (payment === 'wallet' && quote.total > (user?.balance ?? 0))} loading={busy} onClick={place}>
          Pesan {quote ? rupiah(quote.total) : ''}
        </Button>
      </Sheet>
      <PlacePicker open={picker} onClose={() => setPicker(false)} onSelect={setDest} title="Alamat pengantaran" near={dest} />
      <PromoSheet open={promoOpen} onClose={() => setPromoOpen(false)} service={service} onApply={(c) => { setPromo(c); setPromoOpen(false); }} />
    </div>
  );
}
