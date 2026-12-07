import { useState } from 'react';
import { useSession, useLoad, useSocketEvent, useToast } from '../lib/session.jsx';
import { rupiah, fmtDate } from '../lib/format.js';
import { ErrorBox } from '../components/ui.jsx';

const STATUS = { pending: ['Menunggu', 'amber'], paid: ['Terkirim', 'green'], rejected: ['Ditolak', 'red'] };

/** Pencairan: transfer the money manually, then mark it paid (or reject to return it to the wallet). */
export default function AdminWithdrawals() {
  const { api } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const list = useLoad(() => api.get(`/admin/withdrawals${status ? `?status=${status}` : ''}`), [status]);
  useSocketEvent('withdrawal:new', () => list.reload());
  const s = list.data?.summary;

  const pay = async (w) => {
    const ref = window.prompt(`Sudah transfer ${rupiah(w.amount)} ke ${w.providerName} ${w.accountNo} a.n. ${w.holderName}?\nIsi no. referensi transfer (boleh kosong):`, '');
    if (ref === null) return;
    try { await api.post(`/admin/withdrawals/${w.id}/paid`, { ref: ref || undefined }); list.reload(); toast('Ditandai terkirim', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const reject = async (w) => {
    const reason = window.prompt(`Tolak penarikan ${rupiah(w.amount)} milik ${w.user?.name}? Dana kembali ke dompet driver.\nAlasan (dikirim ke driver):`);
    if (!reason) return;
    try { await api.post(`/admin/withdrawals/${w.id}/reject`, { reason }); list.reload(); toast('Ditolak, dana dikembalikan', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => toast('Disalin'));

  return (
    <>
      <h1>Pencairan saldo driver</h1>
      {s && (
        <div className="kpis">
          <div className={`kpi ${s.pendingCount ? 'warn' : ''}`}><small>Menunggu transfer</small><b>{s.pendingCount}</b></div>
          <div className="kpi"><small>Total menunggu</small><b>{rupiah(s.pendingTotal)}</b></div>
          <div className="kpi"><small>Dicairkan 30 hari</small><b>{rupiah(s.paid30d)}</b></div>
          <div className="kpi"><small>Biaya tarik 30 hari</small><b>{rupiah(s.fees30d)}</b></div>
        </div>
      )}
      <p className="muted small mt">Transfer dari rekening perusahaan ke rekening di bawah, lalu tandai <b>Sudah transfer</b>. Pastikan nama pemilik rekening sesuai nama driver; kalau tidak, tolak.</p>
      <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 200 }}>
        <option value="pending">Menunggu</option><option value="paid">Terkirim</option><option value="rejected">Ditolak</option><option value="">Semua</option>
      </select>
      <ErrorBox error={list.error} />
      <div className="table-wrap mt">
        <table>
          <thead><tr><th>Waktu</th><th>Driver</th><th>Nominal</th><th>Tujuan</th><th>Status</th><th /></tr></thead>
          <tbody>{(list.data?.items || []).map((w) => (
            <tr key={w.id}>
              <td className="small">{fmtDate(w.createdAt)}<br /><span className="muted">WD-{w.id}</span></td>
              <td>{w.user?.name}<br /><small className="muted">{w.user?.phone} • saldo {rupiah(w.user?.balance ?? 0)}</small></td>
              <td><b>{rupiah(w.amount)}</b>{w.fee ? <><br /><small className="muted">+ biaya {rupiah(w.fee)}</small></> : null}</td>
              <td className="small">{w.providerName}<br /><b>{w.accountNo}</b> <button className="link small" onClick={() => copy(w.accountNo)}>Salin</button><br />a.n. {w.holderName}
                {w.holderName.toLowerCase() !== (w.user?.name || '').toLowerCase() && <><br /><span className="tag amber">Nama beda dengan akun</span></>}</td>
              <td><span className={`tag ${STATUS[w.status][1]}`}>{STATUS[w.status][0]}</span>
                {w.processedAt && <><br /><small className="muted">{fmtDate(w.processedAt)}{w.processedBy ? ` • ${w.processedBy}` : ''}</small></>}
                {w.transferRef && <><br /><small className="muted">Ref. {w.transferRef}</small></>}
                {w.status === 'rejected' && w.note && <><br /><small className="red">{w.note}</small></>}</td>
              <td>{w.status === 'pending' && <><button className="link" onClick={() => pay(w)}>Sudah transfer</button> · <button className="link danger" onClick={() => reject(w)}>Tolak</button></>}</td>
            </tr>
          ))}</tbody>
        </table>
        {list.data?.items.length === 0 && <p className="muted pad">Tidak ada data.</p>}
      </div>
    </>
  );
}
