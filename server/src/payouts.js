/**
 * Tarik saldo driver: the driver saves a bank / e-wallet account (password required) and requests
 * a withdrawal. The amount + fee is held from the wallet immediately; an admin transfers the money
 * and marks it paid, or rejects it (everything is returned to the wallet).
 */
import { ctx } from './ctx.js';
import { tx } from './db.js';
import { bad, conflict, forbidden, int, notFound, str } from './errors.js';
import { verifyPassword, checkLoginRate } from './auth.js';
import { postTx } from './wallet.js';
import { emitToUser, emitAdmins } from './realtime.js';
import { audit } from './settings.js';

export const PROVIDERS = {
  bank: { BCA: 'BCA', BRI: 'BRI', BNI: 'BNI', MANDIRI: 'Mandiri', BSI: 'BSI', CIMB: 'CIMB Niaga', PERMATA: 'Permata', BTN: 'BTN', DANAMON: 'Danamon', JAGO: 'Bank Jago', SEABANK: 'SeaBank', BPD: 'BPD (bank daerah)' },
  ewallet: { DANA: 'DANA', OVO: 'OVO', GOPAY: 'GoPay', SHOPEEPAY: 'ShopeePay', LINKAJA: 'LinkAja' },
};
const rp = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;
export const maskAccount = (no) => (no.length <= 4 ? no : `•••• ${no.slice(-4)}`);
const opts = () => ctx.settings.fees;

function accountOut(a, { full = false } = {}) {
  if (!a) return null;
  return { kind: a.kind, provider: a.provider, providerName: PROVIDERS[a.kind]?.[a.provider] || a.provider,
    accountNo: full ? a.account_no : maskAccount(a.account_no), holderName: a.holder_name, updatedAt: a.updated_at, lockedUntil: a.locked_until };
}

export function withdrawalOut(w, { admin = false } = {}) {
  const out = { id: w.id, amount: w.amount, fee: w.fee, kind: w.kind, provider: w.provider, providerName: PROVIDERS[w.kind]?.[w.provider] || w.provider,
    accountNo: admin ? w.account_no : maskAccount(w.account_no), accountMasked: maskAccount(w.account_no), holderName: w.holder_name,
    status: w.status, note: w.note, transferRef: w.transfer_ref, createdAt: w.created_at, processedAt: w.processed_at };
  if (admin) {
    out.user = ctx.db.prepare('SELECT id, name, phone, balance FROM users WHERE id = ?').get(w.user_id) || null;
    out.processedBy = w.admin_id ? ctx.db.prepare('SELECT name FROM users WHERE id = ?').get(w.admin_id)?.name : null;
  }
  return out;
}

export function payoutState(userId) {
  const db = ctx.db;
  return {
    account: accountOut(db.prepare('SELECT * FROM payout_accounts WHERE user_id = ?').get(userId)),
    providers: PROVIDERS,
    minAmount: opts().withdrawMin,
    fee: opts().withdrawFee,
    balance: db.prepare('SELECT balance FROM users WHERE id = ?').get(userId).balance,
    pending: db.prepare(`SELECT COUNT(*) n FROM withdrawals WHERE user_id = ? AND status = 'pending'`).get(userId).n > 0,
    history: db.prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(userId).map((w) => withdrawalOut(w)),
  };
}

/** Changing where money goes is sensitive: the account password is required. */
export function savePayoutAccount(user, body) {
  const limiter = checkLoginRate(`payout|${user.id}`);
  const row = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (!body?.password || !verifyPassword(String(body.password), row.password_hash)) { limiter.fail(); throw forbidden('Kata sandi salah'); }
  limiter.ok();
  const kind = body.kind === 'ewallet' ? 'ewallet' : body.kind === 'bank' ? 'bank' : null;
  if (!kind) throw bad('Pilih bank atau e-wallet');
  const provider = String(body.provider || '').toUpperCase();
  if (!PROVIDERS[kind][provider]) throw bad('Bank / e-wallet tidak dikenal');
  const accountNo = String(body.accountNo || '').replace(/[\s-]/g, '');
  if (kind === 'bank' && !/^\d{6,20}$/.test(accountNo)) throw bad('Nomor rekening harus 6–20 digit angka');
  if (kind === 'ewallet' && !/^(08|628)\d{7,12}$/.test(accountNo)) throw bad('Nomor e-wallet harus nomor HP, cth. 0812xxxxxxx');
  const holder = str(body.holderName, 'Nama pemilik rekening', { min: 3, max: 80 });
  if (!/^[\p{L} .,'-]+$/u.test(holder)) throw bad('Nama pemilik rekening hanya boleh huruf');
  // First account: usable right away. Changing it later locks withdrawals for a while.
  ctx.db.prepare(`INSERT INTO payout_accounts (user_id, kind, provider, account_no, holder_name) VALUES (?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET kind = excluded.kind, provider = excluded.provider, account_no = excluded.account_no,
    holder_name = excluded.holder_name, updated_at = datetime('now'), locked_until = datetime('now', ?)`)
    .run(user.id, kind, provider, accountNo, holder, `+${ctx.config.payoutAccountCooldownMin} minutes`);
  audit(user.id, 'payout_account.update', { kind, provider, accountNo: maskAccount(accountNo) });
  emitToUser(user.id, 'toast', { message: 'Rekening pencairan disimpan' });
  return payoutState(user.id);
}

export function requestWithdrawal(user, body) {
  const db = ctx.db;
  const acc = db.prepare('SELECT * FROM payout_accounts WHERE user_id = ?').get(user.id);
  if (!acc) throw bad('Simpan rekening pencairan dulu');
  // A changed account must wait a little: limits damage if a login was stolen.
  const waitMin = db.prepare(`SELECT (julianday(locked_until) - julianday('now')) * 1440 AS m FROM payout_accounts WHERE user_id = ?`).get(user.id).m;
  if (waitMin > 0) throw conflict(`Rekening baru diubah. Demi keamanan, penarikan bisa dilakukan ${Math.ceil(waitMin)} menit lagi.`);
  const amount = int(body?.amount, 'Nominal', { min: opts().withdrawMin, max: 10_000_000 });
  const fee = opts().withdrawFee;
  const id = tx(db, () => {
    if (db.prepare(`SELECT id FROM withdrawals WHERE user_id = ? AND status = 'pending'`).get(user.id)) throw conflict('Masih ada penarikan yang sedang diproses');
    const bal = db.prepare('SELECT balance FROM users WHERE id = ?').get(user.id).balance;
    if (bal < amount + fee) throw bad(`Saldo tidak cukup. Maksimal bisa ditarik ${rp(Math.max(0, bal - fee))}${fee ? ` (biaya ${rp(fee)})` : ''}.`);
    const wid = Number(db.prepare(`INSERT INTO withdrawals (user_id, amount, fee, kind, provider, account_no, holder_name) VALUES (?,?,?,?,?,?,?)`)
      .run(user.id, amount, fee, acc.kind, acc.provider, acc.account_no, acc.holder_name).lastInsertRowid);
    postTx(user.id, 'withdrawal', -(amount + fee), `Tarik saldo ke ${PROVIDERS[acc.kind][acc.provider]} ${maskAccount(acc.account_no)}${fee ? ` (termasuk biaya ${rp(fee)})` : ''}`, `WD-${wid}`);
    return wid;
  });
  emitToUser(user.id, 'wallet:update', {});
  emitAdmins('withdrawal:new', { id, amount });
  return withdrawalOut(db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id));
}

function finish(id, admin, status, fields) {
  const db = ctx.db;
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
  if (!w) throw notFound('Penarikan tidak ditemukan');
  tx(db, () => {
    const u = db.prepare(`UPDATE withdrawals SET status = ?, note = ?, transfer_ref = ?, admin_id = ?, processed_at = datetime('now')
      WHERE id = ? AND status = 'pending'`).run(status, fields.note || null, fields.ref || null, admin.id, id);
    if (u.changes !== 1) throw conflict('Penarikan sudah diproses');
    if (status === 'rejected') postTx(w.user_id, 'refund', w.amount + w.fee, `Penarikan saldo ditolak${fields.note ? `: ${fields.note}` : ''}`, `WD-${w.id}`);
    audit(admin.id, `withdrawal.${status}`, { id, amount: w.amount, ref: fields.ref, note: fields.note });
  });
  const out = withdrawalOut(db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id));
  emitToUser(w.user_id, 'withdrawal:update', out);
  emitToUser(w.user_id, 'wallet:update', {});
  emitToUser(w.user_id, 'toast', { message: status === 'paid' ? `${rp(w.amount)} sudah ditransfer ke ${out.providerName} ${out.accountMasked}` : `Penarikan ${rp(w.amount)} ditolak, dana kembali ke dompet` });
  return withdrawalOut(db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id), { admin: true });
}

export const markPaid = (id, admin, body) => finish(id, admin, 'paid', {
  ref: str(body?.ref, 'No. referensi transfer', { max: 80, optional: true }), note: str(body?.note, 'Catatan', { max: 200, optional: true }) });
export const rejectWithdrawal = (id, admin, body) => finish(id, admin, 'rejected', { note: str(body?.reason, 'Alasan penolakan', { min: 3, max: 200 }) });
