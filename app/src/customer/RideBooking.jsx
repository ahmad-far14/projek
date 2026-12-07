import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useSession, useLoad, useToast } from '../lib/session.jsx';
import { rupiah, SERVICE_UI } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import { Header, Button, Sheet, Field } from '../components/ui.jsx';
import MapView, { toPoints } from '../components/MapView.jsx';
import PlacePicker from '../components/PlacePicker.jsx';
import { useAddress } from './CustomerApp.jsx';

const MODES = {
  ride: { services: ['ride', 'car'], title: { ride: 'ProjekRide', car: 'ProjekCar' }, label: { ride: 'ProjekBike', car: 'ProjekCar' }, pickup: 'Lokasi jemput', dest: 'Tujuan' },
  send: { services: ['send', 'box'], title: { send: 'ProjekSend', box: 'ProjekBox' }, label: { send: 'ProjekSend (Motor)', box: 'ProjekBox (Mobil)' }, pickup: 'Lokasi ambil barang', dest: 'Lokasi tujuan' },
};

export function PaymentPicker({ value, onChange, balance, total }) {
  return (
    <div className="pay-methods">
      <button type="button" className={`pay-method ${value === 'wallet' ? 'on' : ''}`} onClick={() => onChange('wallet')}>
        <span className="pay-logo sm">P</span><span className="grow"><b>ProjekPay</b><small className="muted">Saldo {rupiah(balance)}</small></span>
        {value === 'wallet' && <Icon name="check" size={18} className="green" />}
      </button>
      <button type="button" className={`pay-method ${value === 'cash' ? 'on' : ''}`} onClick={() => onChange('cash')}>
        <span className="pay-logo sm cash">💵</span><span className="grow"><b>Tunai</b><small className="muted">Bayar ke driver</small></span>
        {value === 'cash' && <Icon name="check" size={18} className="green" />}
      </button>
      {value === 'wallet' && total > balance && (
        <p className="warn">Saldo ProjekPay kurang {rupiah(total - balance)}. <Link to="/pay?tab=topup">Top up</Link> atau pilih Tunai.</p>
      )}
    </div>
  );
}

export function PromoSheet({ open, onClose, service, onApply }) {
  const { api } = useSession();
  const promos = useLoad(() => (open ? api.get('/promos') : Promise.resolve([])), [open]);
  const [code, setCode] = useState('');
  const list = (promos.data || []).filter((p) => !p.service || p.service === service);
  return (
    <Sheet open={open} onClose={onClose} title="Gunakan Promo">
      <form className="row gap" onSubmit={(e) => { e.preventDefault(); if (code.trim()) onApply(code.trim().toUpperCase()); }}>
        <input className="grow" placeholder="Masukkan kode promo" value={code} onChange={(e) => setCode(e.target.value)} />
        <Button>Pakai</Button>
      </form>
      <p className="section-label">Promo tersedia</p>
      {list.length === 0 && <p className="muted">Belum ada promo untuk layanan ini.</p>}
      {list.map((p) => (
        <button key={p.code} className="promo-row" onClick={() => onApply(p.code)}>
          <span className="promo-badge">%</span>
          <span className="grow"><b>{p.title}</b><small className="muted">{p.description}</small><small className="code">{p.code}</small></span>
        </button>
      ))}
    </Sheet>
  );
}

export default function RideBooking({ mode }) {
  const { service: initial } = useParams();
  const cfg = MODES[mode];
  const { api, user, refreshUser } = useSession();
  const { address } = useAddress();
  const toast = useToast();
  const nav = useNavigate();
  const [service, setService] = useState(cfg.services.includes(initial) ? initial : cfg.services[0]);
  const [pickup, setPickup] = useState(address);
  const [dest, setDest] = useState(null);
  const [picker, setPicker] = useState(null); // 'pickup' | 'dest'
  const [estimates, setEstimates] = useState(null);
  const [estErr, setEstErr] = useState(null);
  const [promo, setPromo] = useState(null);
  const [promoOpen, setPromoOpen] = useState(false);
  const [payment, setPayment] = useState('wallet');
  const [notes, setNotes] = useState('');
  const [recipient, setRecipient] = useState({ recipientName: '', recipientPhone: '', packageDesc: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => { refreshUser().catch(() => {}); }, [refreshUser]);

  useEffect(() => {
    if (!pickup || !dest) { setEstimates(null); return; }
    let alive = true;
    setEstErr(null);
    api.post('/orders/estimate', { services: cfg.services, pickup, destination: dest })
      .then((r) => alive && setEstimates(r))
      .catch((e) => alive && (setEstimates(null), setEstErr(e.message)));
    return () => { alive = false; };
  }, [pickup, dest, api, cfg.services]);

  // promo-specific quote for the selected service
  const [promoQuote, setPromoQuote] = useState(null);
  useEffect(() => {
    if (!promo || !pickup || !dest) { setPromoQuote(null); return; }
    let alive = true;
    api.post('/orders/estimate', { service, pickup, destination: dest, promoCode: promo })
      .then((r) => alive && setPromoQuote(r[0]))
      .catch((e) => { if (alive) { toast(e.message, 'error'); setPromo(null); } });
    return () => { alive = false; };
  }, [promo, service, pickup, dest, api, toast]);

  const selected = useMemo(() => {
    if (promoQuote && promoQuote.service === service) return promoQuote;
    return estimates?.find((e) => e.service === service) || null;
  }, [estimates, promoQuote, service]);

  const order = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const body = { service, pickup, destination: dest, paymentMethod: payment, promoCode: promo || undefined, notes: notes || undefined };
      if (mode === 'send') Object.assign(body, recipient);
      const o = await api.post('/orders', body);
      nav(`/order/${o.id}`, { replace: true });
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const missingRecipient = mode === 'send' && (!recipient.recipientName || !recipient.recipientPhone || !recipient.packageDesc);
  const insufficient = payment === 'wallet' && selected && selected.total > (user?.balance ?? 0);

  return (
    <div className="page booking">
      <Header title={cfg.title[service]} />
      <MapView height={220} markers={[pickup && { id: 'p', ...pickup, icon: 'pickup' }, dest && { id: 'd', ...dest, icon: 'dest' }].filter(Boolean)}
        route={toPoints(estimates?.[0]?.route) || (pickup && dest ? [pickup, dest] : null)} />
      <div className="card route-card">
        <button className="loc-row" onClick={() => setPicker('pickup')}>
          <span className="dot green" /><span className="grow"><small className="muted">{cfg.pickup}</small><b>{pickup?.name || 'Pilih lokasi'}</b></span><Icon name="chevron" size={18} />
        </button>
        <div className="divider" />
        <button className="loc-row" onClick={() => setPicker('dest')}>
          <span className="dot red" /><span className="grow"><small className="muted">{cfg.dest}</small><b className={dest ? '' : 'muted'}>{dest?.name || 'Mau ke mana?'}</b></span><Icon name="chevron" size={18} />
        </button>
      </div>

      {estErr && <p className="warn pad">{estErr}</p>}
      {!dest && <p className="muted center pad">Tentukan {cfg.dest.toLowerCase()} untuk melihat harga.</p>}

      {estimates && (
        <div className="options">
          {estimates.map((e) => {
            const shown = promoQuote && promoQuote.service === e.service ? promoQuote : e;
            return (
              <button key={e.service} className={`option ${service === e.service ? 'on' : ''}`} onClick={() => setService(e.service)}>
                <span className="opt-icon">{SERVICE_UI[e.service].icon}</span>
                <span className="grow"><b>{cfg.label[e.service]}</b><small className="muted">± {e.etaMin} menit · {e.distanceKm} km</small>
                  {shown.subscription && <small className="tag orange">🎫 {shown.subscription.name}</small>}</span>
                <span className="opt-price">
                  {shown.discount > 0 && <s className="muted small">{rupiah(shown.total + shown.discount)}</s>}
                  <b>{rupiah(shown.total)}</b>
                </span>
                {service === e.service && <span className="check-badge"><Icon name="check" size={14} stroke={3} /></span>}
              </button>
            );
          })}
        </div>
      )}

      {mode === 'send' && dest && (
        <div className="card form-card">
          <Field label="Nama penerima"><input value={recipient.recipientName} onChange={(e) => setRecipient({ ...recipient, recipientName: e.target.value })} /></Field>
          <Field label="No. HP penerima"><input inputMode="tel" placeholder="08xxxxxxxxxx" value={recipient.recipientPhone} onChange={(e) => setRecipient({ ...recipient, recipientPhone: e.target.value })} /></Field>
          <Field label="Isi paket"><input placeholder="cth. Dokumen, pakaian" value={recipient.packageDesc} onChange={(e) => setRecipient({ ...recipient, packageDesc: e.target.value })} /></Field>
        </div>
      )}

      {dest && (
        <>
          <div className="card form-card">
            <Field label="Catatan untuk driver (opsional)"><input placeholder="cth. Pagar hijau, depan minimarket" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={250} /></Field>
          </div>
          <button className="card promo-btn" onClick={() => setPromoOpen(true)}>
            <span className="promo-badge">%</span>
            <span className="grow">{promo ? <><b>Promo {promo}</b><small className="green">Hemat {rupiah(selected?.discount || 0)}</small></>
              : selected?.subscription ? <><b>Paket {selected.subscription.name}</b><small className="green">Hemat {rupiah(selected.discount)} • ketuk untuk pakai promo</small></> : <b>Gunakan Promo</b>}</span>
            {promo ? <span className="link" onClick={(e) => { e.stopPropagation(); setPromo(null); }}>Hapus</span> : <Icon name="chevron" size={18} />}
          </button>
          <div className="card"><PaymentPicker value={payment} onChange={setPayment} balance={user?.balance ?? 0} total={selected?.total ?? 0} /></div>
        </>
      )}

      <div className="sticky-cta">
        <Button className="block" disabled={!selected || missingRecipient || insufficient} loading={busy} onClick={order}>
          Pesan {cfg.label[service]} {selected ? rupiah(selected.total) : ''}
        </Button>
      </div>

      <PlacePicker open={picker === 'pickup'} onClose={() => setPicker(null)} onSelect={setPickup} title={cfg.pickup} near={pickup} />
      <PlacePicker open={picker === 'dest'} onClose={() => setPicker(null)} onSelect={setDest} title={cfg.dest} near={pickup} />
      <PromoSheet open={promoOpen} onClose={() => setPromoOpen(false)} service={service} onApply={(c) => { setPromo(c); setPromoOpen(false); }} />
    </div>
  );
}
