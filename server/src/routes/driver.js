import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireAuth, publicUser } from '../auth.js';
import { bad, conflict, forbidden, notFound, int, oneOf, str } from '../errors.js';
import { activeOrderForDriver, updateDriverLocation } from '../drivers.js';
import { getOfferForDriver, assertOffer, rejectOffer, onDriverAvailable } from '../matching.js';
import { acceptOrder, advanceOrder, cancelByDriver, serializeOrder, stopByDriver, rateCustomer, getOrderRow } from '../orders.js';
import { openAccidentForDriver, reportIncident } from '../safety.js';
import { saveImage, signedUrl } from '../files.js';
import { emitAdmins } from '../realtime.js';
import { driverSubState, buyDriverPlan, setDriverAutoRenew, activeDriverSub, serializeDriverSub, plansFor } from '../driverPlans.js';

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
    activeOrder: active ? serializeOrder(active, 'driver') : null,
    openIncident: openAccidentForDriver(req.user.id),
    documents: documents(req.user.id),
    offer: getOfferForDriver(req.user.id),
    summary: summary(req.user.id),
    subscription: (() => { const s = activeDriverSub(req.user.id); return s ? serializeDriverSub(s) : null; })(),
    subscriptionAvailable: plansFor(req.user.id).length > 0,
  });
});

// Langganan driver: pay a fee, get a lower commission.
r.get('/subscription', (req, res) => res.json(driverSubState(req.user.id)));
r.post('/subscription/plans/:id/buy', (req, res) => {
  buyDriverPlan(req.user, int(req.params.id, 'id', { min: 1 }), { autoRenew: req.body.autoRenew === true });
  res.status(201).json(driverSubState(req.user.id));
});
r.patch('/subscription/:id', (req, res) => {
  setDriverAutoRenew(req.user, int(req.params.id, 'id', { min: 1 }), req.body.autoRenew === true);
  res.json(driverSubState(req.user.id));
});

r.post('/online', (req, res) => {
  const online = !!req.body.online;
  const d = driverRow(req.user.id);
  if (online) {
    if (!d.approved) throw forbidden('Akun driver kamu masih menunggu verifikasi admin');
    if (openAccidentForDriver(req.user.id)) throw forbidden('Akun ditahan sementara sampai laporan kecelakaan selesai ditangani tim Projek');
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
  res.json(advanceOrder(int(req.params.id, 'id', { min: 1 }), req.user, next, { pin: req.body.pin }));
});

r.post('/orders/:id/cancel', (req, res) => {
  res.json(cancelByDriver(int(req.params.id, 'id', { min: 1 }), req.user));
});

// End the trip early because the passenger is a problem; files an incident for review.
r.post('/orders/:id/stop', (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const reason = str(req.body.reason, 'Alasan', { min: 5, max: 500 });
  const order = stopByDriver(id, req.user, reason);
  reportIncident(req.user, { orderId: id, type: 'passenger_problem', description: reason, blockOther: !!req.body.blockOther });
  res.json(order);
});

r.post('/orders/:id/rate-customer', (req, res) => {
  res.json(rateCustomer(int(req.params.id, 'id', { min: 1 }), req.user, req.body || {}));
});

r.get('/orders/:id', (req, res) => {
  const o = getOrderRow(int(req.params.id, 'id', { min: 1 }));
  if (!o || o.driver_id !== req.user.id) throw notFound('Pesanan tidak ditemukan');
  res.json(serializeOrder(o, 'driver'));
});

// Identity documents for verification (KTP, SIM, STNK, selfie). Required before approval.
export const DOC_TYPES = ['ktp', 'sim', 'stnk', 'selfie'];
function documents(userId) {
  const rows = ctx.db.prepare('SELECT * FROM driver_documents WHERE user_id = ?').all(userId);
  return DOC_TYPES.map((type) => {
    const d = rows.find((x) => x.type === type);
    return { type, uploaded: !!d, uploadedAt: d?.uploaded_at ?? null, url: d ? signedUrl(d.file) : null };
  });
}

r.get('/documents', (req, res) => res.json(documents(req.user.id)));

r.post('/documents', (req, res) => {
  const type = oneOf(req.body.type, 'Jenis dokumen', DOC_TYPES);
  if (driverRow(req.user.id).approved) throw conflict('Akun sudah terverifikasi. Hubungi admin untuk mengganti dokumen.');
  const file = saveImage(req.body.image);
  ctx.db.prepare(`INSERT INTO driver_documents (user_id, type, file) VALUES (?,?,?)
    ON CONFLICT(user_id, type) DO UPDATE SET file = excluded.file, uploaded_at = datetime('now')`).run(req.user.id, type, file);
  res.status(201).json(documents(req.user.id));
});

export default r;
