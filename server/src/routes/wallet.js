import { Router } from 'express';
import { ctx } from '../ctx.js';
import { tx } from '../db.js';
import { requireAuth } from '../auth.js';
import { bad, int, notFound, phone, str, HttpError } from '../errors.js';
import { postTx, listTx } from '../wallet.js';
import { midtransEnabled, createSnapTopup, checkTopup, topupOut } from '../payments.js';

const r = Router();
r.use(requireAuth('customer', 'driver'));

const balanceOf = (id) => ctx.db.prepare('SELECT balance FROM users WHERE id = ?').get(id).balance;

r.get('/', (req, res) => {
  res.json({
    balance: balanceOf(req.user.id),
    transactions: listTx(req.user.id, Number(req.query.limit) || 50),
    gateway: midtransEnabled() ? 'midtrans' : 'simulasi',
    topups: ctx.db.prepare(`SELECT * FROM topups WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 10`).all(req.user.id).map(topupOut),
  });
});

// Top up. With MIDTRANS_SERVER_KEY set, a Snap payment page is created and the wallet is credited
// by the webhook. Without it (development), the payment is simulated and credited immediately.
r.post('/topup', async (req, res) => {
  const amount = int(req.body.amount, 'Nominal', { min: 10000, max: 10000000 });
  if (midtransEnabled()) {
    const t = await createSnapTopup(req.user, amount);
    return res.status(201).json({ pending: true, topup: t, balance: balanceOf(req.user.id) });
  }
  if (!ctx.config.allowSimulation) throw new HttpError(503, 'Top up belum tersedia. Hubungi admin.');
  const method = str(req.body.method, 'Metode', { max: 40, optional: true }) || 'Virtual Account';
  tx(ctx.db, () => postTx(req.user.id, 'topup', amount, `Top Up via ${method} (simulasi)`));
  res.json({ pending: false, balance: balanceOf(req.user.id) });
});

r.post('/topups/:id/check', async (req, res) => {
  const t = await checkTopup(req.user, String(req.params.id));
  res.json({ topup: t, balance: balanceOf(req.user.id) });
});

// "Bayar": send ProjekPay balance to another user by phone number.
r.post('/transfer', (req, res) => {
  const ph = phone(req.body.phone, 'Nomor tujuan');
  const amount = int(req.body.amount, 'Nominal', { min: 1000, max: 10000000 });
  const note = str(req.body.note, 'Catatan', { max: 100, optional: true });
  const to = ctx.db.prepare('SELECT * FROM users WHERE phone = ? AND is_active = 1').get(ph);
  if (!to || to.role === 'admin') throw notFound('Nomor tujuan belum terdaftar di Projek');
  if (to.id === req.user.id) throw bad('Tidak bisa transfer ke diri sendiri');
  tx(ctx.db, () => {
    postTx(req.user.id, 'transfer_out', -amount, `Bayar ke ${to.name}${note ? ` – ${note}` : ''}`);
    postTx(to.id, 'transfer_in', amount, `Terima dari ${req.user.name}${note ? ` – ${note}` : ''}`);
  });
  res.json({ balance: balanceOf(req.user.id), recipient: { name: to.name, phone: to.phone } });
});

r.get('/lookup', (req, res) => {
  const ph = phone(req.query.phone, 'Nomor tujuan');
  const to = ctx.db.prepare(`SELECT name FROM users WHERE phone = ? AND is_active = 1 AND role != 'admin'`).get(ph);
  if (!to) throw notFound('Nomor tujuan belum terdaftar di Projek');
  res.json({ name: to.name });
});

export default r;
