import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireAuth } from '../auth.js';
import { int, oneOf } from '../errors.js';
import { payoutState, savePayoutAccount, requestWithdrawal, withdrawalOut, markPaid, rejectWithdrawal } from '../payouts.js';
import { vapidPublicKey, saveSubscription, removeSubscription, pushCount, sendPush } from '../push.js';

// ---------- driver: tarik saldo ----------
const r = Router();
r.use(requireAuth('driver'));
r.get('/', (req, res) => res.json(payoutState(req.user.id)));
r.put('/account', (req, res) => res.json(savePayoutAccount(req.user, req.body)));
r.post('/withdraw', (req, res) => res.status(201).json(requestWithdrawal(req.user, req.body)));
export default r;

// ---------- admin: pencairan ----------
export const adminWithdrawalRoutes = Router();
const a = adminWithdrawalRoutes;
a.use(requireAuth('admin'));
a.get('/', (req, res) => {
  const status = req.query.status ? oneOf(req.query.status, 'Status', ['pending', 'paid', 'rejected']) : null;
  const rows = ctx.db.prepare(`SELECT * FROM withdrawals ${status ? 'WHERE status = ?' : ''} ORDER BY ${status === 'pending' ? 'id' : 'id DESC'} LIMIT 300`)
    .all(...(status ? [status] : []));
  const sum = ctx.db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM withdrawals WHERE status = 'pending'`).get();
  const paid30 = ctx.db.prepare(`SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(fee),0) fees FROM withdrawals WHERE status = 'paid' AND processed_at >= datetime('now','-30 days')`).get();
  res.json({ summary: { pendingCount: sum.n, pendingTotal: sum.total, paid30d: paid30.total, fees30d: paid30.fees }, items: rows.map((w) => withdrawalOut(w, { admin: true })) });
});
a.post('/:id/paid', (req, res) => res.json(markPaid(int(req.params.id, 'id', { min: 1 }), req.user, req.body)));
a.post('/:id/reject', (req, res) => res.json(rejectWithdrawal(int(req.params.id, 'id', { min: 1 }), req.user, req.body)));

// ---------- push notifications (any signed-in user) ----------
export const pushRoutes = Router();
const p = pushRoutes;
p.get('/key', (_req, res) => res.json({ publicKey: ctx.config.pushEnabled ? vapidPublicKey() : null }));
p.use(requireAuth());
p.get('/status', (req, res) => res.json({ devices: pushCount(req.user.id) }));
p.post('/subscribe', (req, res) => { saveSubscription(req.user.id, req.body, req.get('user-agent')); res.status(201).json({ devices: pushCount(req.user.id) }); });
p.post('/unsubscribe', (req, res) => { removeSubscription(req.user.id, req.body?.endpoint); res.json({ devices: pushCount(req.user.id) }); });
p.post('/test', async (req, res) => {
  const sent = await sendPush(req.user.id, { title: 'Notifikasi aktif ✅', body: 'Kamu akan menerima pemberitahuan order walau aplikasi tertutup.', url: '/', tag: 'test' });
  res.json({ sent });
});
