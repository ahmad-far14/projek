import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireAuth, publicUser } from '../auth.js';
import { bad, conflict, forbidden, int, oneOf } from '../errors.js';
import { activeOrderForDriver, updateDriverLocation } from '../drivers.js';
import { getOfferForDriver, assertOffer, rejectOffer, onDriverAvailable } from '../matching.js';
import { acceptOrder, advanceOrder, cancelByDriver, serializeOrder } from '../orders.js';
import { emitAdmins } from '../realtime.js';

const r = Router();
r.use(requireAuth('driver'));

const driverRow = (id) => ctx.db.prepare('SELECT * FROM drivers WHERE user_id = ?').get(id);

function summary(userId) {
  // Earnings = driver's share of completed trips today (cash or wallet), not wallet movements.
  const today = ctx.db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(driver_earning),0) AS net FROM orders
    WHERE driver_id = ? AND status = 'completed' AND date(completed_at) = date('now')`).get(userId);
  return { todayNet: today.net, todayTrips: today.n };
}

r.get('/state', (req, res) => {
  const active = activeOrderForDriver(req.user.id);
  res.json({
    user: publicUser(req.user),
    activeOrder: active ? serializeOrder(active) : null,
    offer: getOfferForDriver(req.user.id),
    summary: summary(req.user.id),
  });
});

r.post('/online', (req, res) => {
  const online = !!req.body.online;
  const d = driverRow(req.user.id);
  if (online) {
    if (!d.approved) throw forbidden('Akun driver kamu masih menunggu verifikasi admin');
    if (req.user.balance < ctx.config.driverMinBalance) throw bad('Saldo minus melebihi batas. Top up dulu untuk bisa online.');
    if (req.body.lat !== undefined) updateDriverLocation(req.user.id, req.body);
    if (driverRow(req.user.id).lat == null) throw bad('Lokasi belum tersedia. Aktifkan GPS.');
    if (d.status === 'offline') ctx.db.prepare(`UPDATE drivers SET status = 'online' WHERE user_id = ?`).run(req.user.id);
  } else {
    if (d.status === 'busy') throw conflict('Selesaikan pesanan aktif dulu sebelum offline');
    ctx.db.prepare(`UPDATE drivers SET status = 'offline' WHERE user_id = ?`).run(req.user.id);
  }
  const user = publicUser(ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
  emitAdmins('driver:location', { driverId: req.user.id, lat: user.driver.lat, lng: user.driver.lng, status: user.driver.status });
  if (online) onDriverAvailable();
  res.json({ user });
});

r.post('/location', (req, res) => {
  updateDriverLocation(req.user.id, req.body);
  res.json({ ok: true });
});

r.post('/offers/:id/accept', (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  assertOffer(id, req.user.id);
  res.json(acceptOrder(id, req.user));
});

r.post('/offers/:id/reject', (req, res) => {
  rejectOffer(int(req.params.id, 'id', { min: 1 }), req.user.id);
  res.json({ ok: true });
});

r.post('/orders/:id/status', (req, res) => {
  const next = oneOf(req.body.status, 'Status', ['arrived', 'on_trip', 'completed']);
  res.json(advanceOrder(int(req.params.id, 'id', { min: 1 }), req.user, next));
});

r.post('/orders/:id/cancel', (req, res) => {
  res.json(cancelByDriver(int(req.params.id, 'id', { min: 1 }), req.user));
});

export default r;
