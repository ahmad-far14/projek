import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession, useToast, useLoad } from '../lib/session.jsx';
import { rupiah, fmtDate } from '../lib/format.js';
import { Header, Button, Sheet, Spinner, ErrorBox, Empty } from '../components/ui.jsx';

const VEHICLE = { any: 'Motor & mobil', bike: 'Motor', car: 'Mobil' };
const STATUS = { active: 'Aktif', expired: 'Berakhir', cancelled: 'Dihentikan' };

export function timeLeft(endsAt) {
  const ms = new Date(endsAt.replace(' ', 'T') + 'Z') - Date.now();
  if (ms <= 0) return 'berakhir';
  const h = Math.floor(ms / 3600000);
  if (h >= 48) return `sisa ${Math.ceil(ms / 86400000)} hari`;
  if (h >= 1) return `sisa ${h} jam`;
  return `sisa ${Math.max(1, Math.ceil(ms / 60000))} menit`;
}

/** Langganan driver: pay a fee from the wallet, keep (almost) the whole fare. */
export default function DriverLangganan() {
  const { api, user, refreshUser } = useSession();
  const toast = useToast();
  const d = useLoad(() => api.get('/driver/subscription'), []);
  const [buy, setBuy] = useState(null);
  const [autoRenew, setAutoRenew] = useState(true);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    try {
      d.setData(await api.post(`/driver/subscription/plans/${buy.id}/buy`, { autoRenew }));
      toast(`Langganan ${buy.name} aktif! Komisi ${buy.commissionPct}% mulai order berikutnya.`, 'success');
      setBuy(null); refreshUser().catch(() => {});
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const toggleRenew = async (s) => {
    try { d.setData(await api.patch(`/driver/subscription/${s.id}`, { autoRenew: !s.autoRenew })); toast(s.autoRenew ? 'Perpanjang otomatis dimatikan' : 'Perpanjang otomatis dinyalakan'); }
    catch (e) { toast(e.message, 'error'); }
  };

  if (d.error) return <div className="page"><Header title="Langganan driver" /><ErrorBox error={d.error} onRetry={d.reload} /></div>;
  if (!d.data) return <div className="page"><Header title="Langganan driver" /><Spinner /></div>;
  const { active, plans, history, normalCommissionPct, enabled } = d.data;
  const balance = user?.balance ?? 0;
  const past = history.filter((s) => s.id !== active?.id);

  return (
    <div className="page">
      <Header title="Langganan driver" />
      <div className="pad grid-gap">
        {active ? (
          <div className="sub-card">
            <div className="row between"><b>{active.name}</b><span className="small">{timeLeft(active.endsAt)}</span></div>
            <small>Komisi {active.commissionPct}% (normal {normalCommissionPct}%) • {VEHICLE[active.vehicle]}</small>
            <small>{active.trips} trip • tambahan pendapatan {rupiah(active.saved)}{active.saved > active.price ? ' 🎉 sudah balik modal' : ` • balik modal setelah ${rupiah(active.price)}`}</small>
            <small>Berlaku s.d. {fmtDate(active.endsAt)}</small>
            <label className="switch small"><input type="checkbox" checked={active.autoRenew} onChange={() => toggleRenew(active)} /> Perpanjang otomatis ({rupiah(active.price)})</label>
          </div>
        ) : (
          <div className="card small">
            <b>Bayar iuran, bawa pulang ongkos utuh</b>
            <p className="muted">Tanpa langganan, komisi platform {normalCommissionPct}% dari ongkos. Dengan langganan, komisi turun (umumnya 0%) selama masa aktif. Biaya aplikasi tetap ditanggung penumpang dan masuk ke platform.</p>
          </div>
        )}

        {!enabled ? <Empty icon="🎫" title="Langganan driver belum tersedia" text="Nantikan paket dari kami." /> : <>
          <p className="section-label">Pilih paket</p>
          {plans.length === 0 && <p className="muted">Belum ada paket untuk kendaraanmu.</p>}
          {plans.map((p) => (
            <div key={p.id} className="plan-card">
              <div className="row between"><b>{p.name}</b><span className="small muted">{VEHICLE[p.vehicle]}</span></div>
              {p.description && <small className="muted">{p.description}</small>}
              <div className="small">✅ Komisi {p.commissionPct}% (hemat {normalCommissionPct - p.commissionPct}% dari setiap ongkos)</div>
              <div className="small">📅 Berlaku {p.durationDays} hari sejak dibeli</div>
              <div className="row between">
                <span className="plan-price">{rupiah(p.price)} <small>/ {p.durationDays} hari</small></span>
                <Button className="sm" disabled={!!active} onClick={() => { setAutoRenew(true); setBuy(p); }}>{active?.planId === p.id ? 'Aktif' : 'Beli'}</Button>
              </div>
            </div>
          ))}
          {active && plans.length > 0 && <p className="muted small">Paket baru bisa dibeli setelah langganan aktif berakhir. Nyalakan perpanjang otomatis agar tidak terputus.</p>}
        </>}

        {past.length > 0 && <>
          <p className="section-label">Riwayat</p>
          {past.map((s) => (
            <div key={s.id} className="kv small">
              <span>{s.name}<br /><span className="muted">{fmtDate(s.startsAt, false)} • {s.trips} trip • +{rupiah(s.saved)}</span></span>
              <span className={`tag ${s.status === 'cancelled' ? 'red' : ''}`}>{STATUS[s.status]}</span>
            </div>
          ))}
        </>}
      </div>

      <Sheet open={!!buy} onClose={() => setBuy(null)} title="Beli langganan">
        {buy && <>
          <h3>{buy.name}</h3>
          <p className="small">Komisi {buy.commissionPct}% untuk semua order yang kamu terima selama {buy.durationDays} hari.</p>
          <div className="kv"><span>Iuran</span><b>{rupiah(buy.price)}</b></div>
          <div className="kv small muted"><span>Dipotong dari dompet</span><span>Saldo {rupiah(balance)}</span></div>
          <label className="switch mt"><input type="checkbox" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} /> Perpanjang otomatis saat berakhir</label>
          {buy.price > balance && <p className="warn">Saldo kurang {rupiah(buy.price - balance)}. <Link to="/driver/dompet?tab=topup">Top up</Link></p>}
          <Button className="block mt" loading={busy} disabled={buy.price > balance} onClick={confirm}>Bayar {rupiah(buy.price)}</Button>
        </>}
      </Sheet>
    </div>
  );
}
