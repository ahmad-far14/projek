/**
 * Midtrans Snap integration for ProjekPay top up.
 * Flow: create pending topup -> Snap redirect -> Midtrans calls our webhook (or the app asks us to
 * re-check status) -> credit the wallet exactly once.
 */
import crypto from 'node:crypto';
import { ctx } from './ctx.js';
import { tx } from './db.js';
import { HttpError, notFound, forbidden } from './errors.js';
import { postTx } from './wallet.js';
import { emitToUser } from './realtime.js';

export const midtransEnabled = () => !!ctx.config.midtransServerKey;
const snapBase = () => (ctx.config.midtransProduction ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com');
const apiBase = () => (ctx.config.midtransProduction ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com');
const authHeader = () => 'Basic ' + Buffer.from(`${ctx.config.midtransServerKey}:`).toString('base64');

export function topupOut(t) {
  return { id: t.id, amount: t.amount, method: t.method, status: t.status, provider: t.provider, redirectUrl: t.redirect_url, createdAt: t.created_at, paidAt: t.paid_at };
}

export async function createSnapTopup(user, amount) {
  const id = `TOPUP-${user.id}-${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  ctx.db.prepare(`INSERT INTO topups (id, user_id, amount, method, provider) VALUES (?,?,?,?, 'midtrans')`).run(id, user.id, amount, 'Midtrans');
  const body = {
    transaction_details: { order_id: id, gross_amount: amount },
    customer_details: { first_name: user.name, phone: user.phone },
    item_details: [{ id: 'TOPUP', price: amount, quantity: 1, name: 'Top Up ProjekPay' }],
    ...(ctx.config.publicUrl ? { callbacks: { finish: `${ctx.config.publicUrl}/pay?tab=topup` } } : {}),
  };
  let data;
  try {
    const res = await fetch(`${snapBase()}/snap/v1/transactions`, {
      method: 'POST',
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok || !data.redirect_url) throw new Error((data.error_messages || []).join(', ') || `HTTP ${res.status}`);
  } catch (e) {
    ctx.db.prepare(`UPDATE topups SET status = 'failed' WHERE id = ?`).run(id);
    console.error('[midtrans] gagal membuat transaksi:', e.message);
    throw new HttpError(502, 'Gagal membuat pembayaran. Coba lagi.');
  }
  ctx.db.prepare('UPDATE topups SET redirect_url = ? WHERE id = ?').run(data.redirect_url, id);
  return topupOut(ctx.db.prepare('SELECT * FROM topups WHERE id = ?').get(id));
}

export function validSignature(n) {
  const expected = crypto.createHash('sha512')
    .update(`${n.order_id}${n.status_code}${n.gross_amount}${ctx.config.midtransServerKey}`).digest('hex');
  const got = String(n.signature_key || '');
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

/** Apply a Midtrans transaction status (from webhook or status API). Idempotent. */
export function applyStatus(n) {
  const t = ctx.db.prepare('SELECT * FROM topups WHERE id = ?').get(String(n.order_id || ''));
  if (!t) throw notFound('Transaksi tidak ditemukan');
  if (Math.round(Number(n.gross_amount)) !== t.amount) throw new HttpError(400, 'Nominal tidak cocok');
  const s = n.transaction_status;
  const paid = s === 'settlement' || (s === 'capture' && (n.fraud_status || 'accept') === 'accept');
  const failed = ['deny', 'cancel', 'expire', 'failure'].includes(s);
  if (paid) {
    const credited = tx(ctx.db, () => {
      const u = ctx.db.prepare(`UPDATE topups SET status = 'paid', method = ?, paid_at = datetime('now') WHERE id = ? AND status = 'pending'`)
        .run(n.payment_type ? `Midtrans (${n.payment_type})` : t.method, t.id);
      if (u.changes !== 1) return null;
      return postTx(t.user_id, 'topup', t.amount, `Top Up via ${n.payment_type ? n.payment_type.replace(/_/g, ' ') : 'Midtrans'}`, t.id);
    });
    if (credited !== null) {
      emitToUser(t.user_id, 'wallet:update', { balance: credited });
      emitToUser(t.user_id, 'toast', { message: `Top up Rp${t.amount.toLocaleString('id-ID')} berhasil` });
    }
  } else if (failed) {
    ctx.db.prepare(`UPDATE topups SET status = 'failed' WHERE id = ? AND status = 'pending'`).run(t.id);
  }
  return topupOut(ctx.db.prepare('SELECT * FROM topups WHERE id = ?').get(t.id));
}

/** Ask Midtrans for the current status (useful when the webhook cannot reach us, e.g. on localhost). */
export async function checkTopup(user, id) {
  const t = ctx.db.prepare('SELECT * FROM topups WHERE id = ?').get(id);
  if (!t) throw notFound('Transaksi tidak ditemukan');
  if (t.user_id !== user.id) throw forbidden();
  if (t.status !== 'pending' || t.provider !== 'midtrans' || !midtransEnabled()) return topupOut(t);
  const res = await fetch(`${apiBase()}/v2/${encodeURIComponent(id)}/status`, { headers: { Authorization: authHeader(), Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const data = await res.json().catch(() => ({}));
  if (data.status_code === '404' || !data.transaction_status) return topupOut(t); // not paid yet
  if (!validSignature(data)) throw new HttpError(502, 'Respons Midtrans tidak valid');
  return applyStatus(data);
}
