/**
 * Langganan:
 *  - Paket hemat: prepaid plans that discount fares for a period (optionally with a trip quota),
 *    applied automatically at checkout and renewed from the wallet when auto-renew is on.
 *  - Antar-jemput rutin: a prepaid weekly schedule (e.g. home → school, Mon–Fri 06:30, back 13:00).
 *    Every trip becomes a normal order shortly before pickup, offered first to the regular driver.
 */
import crypto from 'node:crypto';
import { ctx } from './ctx.js';
import { tx } from './db.js';
import { bad, conflict, forbidden, int, notFound, point, str } from './errors.js';
import { SERVICES, computeFare, haversineKm } from './pricing.js';
import { routeBetween } from './routing.js';
import { postTx } from './wallet.js';
import { emitToUser, emitAdmins } from './realtime.js';
import { publicDriver } from './auth.js';
import { createPrepaidOrder } from './orders.js';
import { audit } from './settings.js';
import { renewDriverSubs } from './driverPlans.js';

const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const DAY = 86400000;
const opts = () => ctx.settings.subscription;
const rp = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;

// ---------- local time (schedules are entered in local time, e.g. WIB) ----------
const offMs = () => ctx.config.tzOffsetMin * 60000;
export function localNow(ms = Date.now()) {
  const d = new Date(ms + offMs());
  return { date: d.toISOString().slice(0, 10), dow: d.getUTCDay() || 7, time: d.toISOString().slice(11, 16) };
}
export function localToEpoch(date, time) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - offMs();
}
export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY).toISOString().slice(0, 10);
}
const dowOf = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7; };

// =====================================================================
// Paket hemat
// =====================================================================
const FARE_SERVICES = () => Object.keys(SERVICES).filter((k) => SERVICES[k].kind !== 'digital');

export function serializePlan(p) {
  return {
    id: p.id, name: p.name, description: p.description, services: p.services.split(','), price: p.price, durationDays: p.duration_days,
    discountType: p.discount_type, discountValue: p.discount_value, maxDiscount: p.max_discount, quota: p.quota, active: !!p.active,
  };
}

export function serializeSub(s, { withUser = false } = {}) {
  const out = {
    id: s.id, planId: s.plan_id, name: s.name, services: s.services.split(','), discountType: s.discount_type, discountValue: s.discount_value,
    maxDiscount: s.max_discount, quota: s.quota, used: s.used, remaining: s.quota == null ? null : Math.max(0, s.quota - s.used),
    price: s.price, startsAt: s.starts_at, endsAt: s.ends_at, status: s.status, autoRenew: !!s.auto_renew, createdAt: s.created_at,
  };
  if (withUser) out.user = ctx.db.prepare('SELECT id, name, phone FROM users WHERE id = ?').get(s.user_id) || null;
  return out;
}

export function planInput(body, partial = false) {
  const o = {};
  const has = (k) => !partial || body[k] !== undefined;
  if (has('name')) o.name = str(body.name, 'Nama paket', { min: 3, max: 60 });
  if (has('description')) o.description = str(body.description, 'Deskripsi', { max: 200, optional: true });
  if (has('services')) {
    const list = Array.isArray(body.services) ? [...new Set(body.services)] : [];
    if (!list.length || list.some((k) => !FARE_SERVICES().includes(k))) throw bad('Pilih layanan yang dicakup paket');
    o.services = list.join(',');
  }
  if (has('price')) o.price = int(body.price, 'Harga paket', { min: 1000, max: 10_000_000 });
  if (has('durationDays')) o.duration_days = int(body.durationDays, 'Masa aktif (hari)', { min: 1, max: 365 });
  if (has('discountType')) {
    if (!['percent', 'flat'].includes(body.discountType)) throw bad('Jenis diskon tidak valid');
    o.discount_type = body.discountType;
  }
  if (has('discountValue')) o.discount_value = int(body.discountValue, 'Nilai diskon', { min: 1, max: 1_000_000 });
  if (has('maxDiscount')) o.max_discount = int(body.maxDiscount, 'Maks. diskon per perjalanan', { min: 0, max: 1_000_000, optional: true });
  if (has('quota')) o.quota = int(body.quota, 'Kuota perjalanan', { min: 1, max: 1000, optional: true });
  if (body.active !== undefined) o.active = body.active ? 1 : 0;
  if (o.discount_type === 'percent' && o.discount_value > 100) throw bad('Diskon persen maksimal 100');
  return o;
}

export function createPlan(body, user) {
  const p = planInput(body);
  const id = Number(ctx.db.prepare(`INSERT INTO sub_plans (name, description, services, price, duration_days, discount_type, discount_value, max_discount, quota, active)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(p.name, p.description, p.services, p.price, p.duration_days, p.discount_type, p.discount_value,
    p.max_discount || null, p.quota, p.active ?? 1).lastInsertRowid);
  audit(user?.id, 'plan.create', { id, name: p.name, price: p.price });
  return serializePlan(ctx.db.prepare('SELECT * FROM sub_plans WHERE id = ?').get(id));
}

export function updatePlan(id, body, user) {
  const cur = ctx.db.prepare('SELECT * FROM sub_plans WHERE id = ?').get(id);
  if (!cur) throw notFound('Paket tidak ditemukan');
  const p = planInput(body, true);
  const merged = { ...cur, ...p };
  if (merged.discount_type === 'percent' && merged.discount_value > 100) throw bad('Diskon persen maksimal 100');
  const cols = Object.keys(p);
  if (cols.length) ctx.db.prepare(`UPDATE sub_plans SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => p[c] ?? null), id);
  audit(user?.id, 'plan.update', { id, ...body });
  return serializePlan(ctx.db.prepare('SELECT * FROM sub_plans WHERE id = ?').get(id));
}

const ACTIVE_SUB = `status = 'active' AND ends_at > datetime('now')`;

/** The customer's active plan giving the biggest discount on this fare (quota permitting). */
export function bestSubscription(userId, service, fare) {
  if (!ctx.settings?.subscription.plansEnabled || !fare) return null;
  let best = null;
  for (const sub of ctx.db.prepare(`SELECT * FROM subscriptions WHERE user_id = ? AND ${ACTIVE_SUB}`).all(userId)) {
    if (!sub.services.split(',').includes(service)) continue;
    if (sub.quota != null && sub.used >= sub.quota) continue;
    let d = sub.discount_type === 'percent' ? Math.floor((fare * sub.discount_value) / 100) : sub.discount_value;
    if (sub.max_discount) d = Math.min(d, sub.max_discount);
    d = Math.min(d, fare);
    if (d > 0 && (!best || d > best.discount)) best = { sub, discount: d };
  }
  return best;
}

function startSub(userId, plan, autoRenew, renewedFrom = null) {
  const now = Date.now();
  const id = Number(ctx.db.prepare(`INSERT INTO subscriptions (user_id, plan_id, name, services, discount_type, discount_value, max_discount, quota,
      price, starts_at, ends_at, auto_renew, renewed_from) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(userId, plan.id, plan.name, plan.services, plan.discount_type, plan.discount_value, plan.max_discount, plan.quota,
      plan.price, sqlTime(now), sqlTime(now + plan.duration_days * DAY), autoRenew ? 1 : 0, renewedFrom).lastInsertRowid);
  postTx(userId, 'subscription', -plan.price, `${renewedFrom ? 'Perpanjang' : 'Beli'} paket ${plan.name}`, `SUB-${id}`);
  return id;
}

export function buyPlan(user, planId, { autoRenew = false } = {}) {
  if (!opts().plansEnabled) throw bad('Paket hemat sedang tidak tersedia');
  const plan = ctx.db.prepare('SELECT * FROM sub_plans WHERE id = ? AND active = 1').get(planId);
  if (!plan) throw notFound('Paket tidak ditemukan');
  const dup = ctx.db.prepare(`SELECT ends_at FROM subscriptions WHERE user_id = ? AND plan_id = ? AND ${ACTIVE_SUB}`).get(user.id, plan.id);
  if (dup) throw conflict('Paket ini masih aktif. Nyalakan perpanjang otomatis agar berlanjut saat berakhir.');
  const id = tx(ctx.db, () => startSub(user.id, plan, autoRenew));
  emitToUser(user.id, 'wallet:update', {});
  return serializeSub(ctx.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id));
}

export function setAutoRenew(user, subId, on) {
  const s = ctx.db.prepare('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?').get(subId, user.id);
  if (!s) throw notFound('Langganan tidak ditemukan');
  if (s.status !== 'active') throw conflict('Langganan sudah tidak aktif');
  ctx.db.prepare('UPDATE subscriptions SET auto_renew = ? WHERE id = ?').run(on ? 1 : 0, s.id);
  return serializeSub(ctx.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(s.id));
}

/** Admin: stop a subscription now, optionally refunding part of the price. */
export function cancelSub(subId, refund, admin) {
  const s = ctx.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(subId);
  if (!s) throw notFound('Langganan tidak ditemukan');
  if (s.status !== 'active') throw conflict('Langganan sudah tidak aktif');
  const amount = int(refund ?? 0, 'Nominal refund', { min: 0, max: s.price });
  tx(ctx.db, () => {
    ctx.db.prepare(`UPDATE subscriptions SET status = 'cancelled', auto_renew = 0, ends_at = datetime('now') WHERE id = ?`).run(s.id);
    if (amount > 0) postTx(s.user_id, 'refund', amount, `Refund paket ${s.name}`, `SUB-${s.id}`);
    audit(admin?.id, 'subscription.cancel', { id: s.id, refund: amount });
  });
  emitToUser(s.user_id, 'toast', { message: `Paket ${s.name} dihentikan oleh admin${amount ? `, ${rp(amount)} dikembalikan ke saldo` : ''}` });
  emitToUser(s.user_id, 'wallet:update', {});
  return serializeSub(ctx.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(s.id), { withUser: true });
}

/** Expire ended subscriptions; renew those with auto-renew when the wallet allows. */
function renewDue() {
  const due = ctx.db.prepare(`SELECT * FROM subscriptions WHERE status = 'active' AND ends_at <= datetime('now')`).all();
  for (const s of due) {
    let msg;
    try {
      tx(ctx.db, () => {
        ctx.db.prepare(`UPDATE subscriptions SET status = 'expired' WHERE id = ? AND status = 'active'`).run(s.id);
        if (!s.auto_renew) { msg = `Paket ${s.name} sudah berakhir`; return; }
        const plan = ctx.db.prepare('SELECT * FROM sub_plans WHERE id = ? AND active = 1').get(s.plan_id);
        if (!plan || !opts().plansEnabled) { msg = `Paket ${s.name} berakhir dan tidak bisa diperpanjang (paket sudah tidak dijual)`; return; }
        startSub(s.user_id, plan, true, s.id);
        msg = `Paket ${plan.name} otomatis diperpanjang (${rp(plan.price)})`;
      });
    } catch (e) {
      // Not enough balance for the renewal: the old one stays expired.
      ctx.db.prepare(`UPDATE subscriptions SET status = 'expired' WHERE id = ? AND status = 'active'`).run(s.id);
      msg = `Paket ${s.name} berakhir. Perpanjang otomatis gagal: ${e.message}`;
    }
    emitToUser(s.user_id, 'toast', { message: msg });
    emitToUser(s.user_id, 'wallet:update', {});
  }
}

// =====================================================================
// Antar-jemput rutin
// =====================================================================
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validate a schedule request and price it. Shared by the quote and create endpoints. */
export async function commuteQuote(user, body) {
  if (!opts().commuteEnabled) throw bad('Antar-jemput rutin sedang tidak tersedia');
  const service = String(body?.service || '');
  if (!['ride', 'car'].includes(service)) throw bad('Pilih ProjekRide atau ProjekCar');
  const svc = SERVICES[service];
  if (svc.enabled === false) throw bad(`${svc.name} sedang tidak tersedia`);
  const pickup = point(body.pickup, 'Lokasi jemput');
  const destination = point(body.destination, 'Tujuan');
  const straight = haversineKm(pickup, destination);
  if (straight < 0.05) throw bad('Lokasi jemput dan tujuan terlalu dekat');
  if (straight > 60) throw bad('Jarak terlalu jauh (maksimal 60 km)');

  const days = Array.isArray(body.days) ? [...new Set(body.days.map(Number))].sort() : [];
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) throw bad('Pilih minimal satu hari');
  const goTime = String(body.goTime || '');
  if (!TIME_RE.test(goTime)) throw bad('Jam berangkat tidak valid');
  const returnTime = body.returnTime ? String(body.returnTime) : null;
  if (returnTime && !TIME_RE.test(returnTime)) throw bad('Jam pulang tidak valid');
  if (returnTime && returnTime <= goTime) throw bad('Jam pulang harus setelah jam berangkat');
  const today = localNow().date;
  const startDate = String(body.startDate || '');
  if (!DATE_RE.test(startDate) || Number.isNaN(Date.parse(startDate))) throw bad('Tanggal mulai tidak valid');
  if (startDate < today) throw bad('Tanggal mulai tidak boleh di masa lalu');
  if (startDate > addDays(today, 30)) throw bad('Tanggal mulai maksimal 30 hari dari sekarang');
  const weeks = int(body.weeks, 'Lama langganan (minggu)', { min: 1, max: opts().commuteMaxWeeks });
  const endDate = addDays(startDate, weeks * 7 - 1);
  const notes = str(body.notes, 'Catatan', { max: 250, optional: true });

  // Trips too close to now can't be dispatched in time, so they are left out.
  const earliest = Date.now() + (opts().commuteLeadMin + 5) * 60000;
  const trips = [];
  for (let d = startDate; d <= endDate; d = addDays(d, 1)) {
    if (!days.includes(dowOf(d))) continue;
    for (const [leg, t] of [['go', goTime], ['return', returnTime]]) {
      if (!t) continue;
      const at = localToEpoch(d, t);
      if (at >= earliest) trips.push({ leg, date: d, time: t, scheduledAt: at });
    }
  }
  if (!trips.length) throw bad('Tidak ada jadwal perjalanan pada periode ini');

  const route = await routeBetween(pickup, destination);
  const distanceKm = route.km;
  const { fare, eta } = computeFare(service, distanceKm);
  const etaMin = route.min ? Math.ceil(route.min * (svc.vehicle === 'bike' ? 0.85 : 1)) + 3 : eta;
  const discount = Math.round((fare * opts().commuteDiscountPct) / 100 / 100) * 100;
  const appFee = ctx.config.appFee;
  const price = fare + appFee - discount;
  const driverEarning = Math.round((fare * (1 - ctx.config.commissionRate)) / 100) * 100;
  return {
    service, serviceName: svc.name, pickup, destination, days, goTime, returnTime, startDate, endDate, weeks, notes,
    distanceKm, etaMin, fare, discount, discountPct: opts().commuteDiscountPct, appFee, price, driverEarning,
    trips, tripCount: trips.length, total: price * trips.length, normalTotal: (fare + appFee) * trips.length, route: route.geometry,
  };
}

export async function createCommute(user, body) {
  const q = await commuteQuote(user, body);
  const code = 'AJR' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
  const id = tx(ctx.db, () => {
    const r = ctx.db.prepare(`INSERT INTO commutes (code, user_id, service, pickup_name, pickup_address, pickup_lat, pickup_lng,
      dest_name, dest_address, dest_lat, dest_lng, days, go_time, return_time, start_date, end_date, distance_km, eta_min,
      fare, discount, app_fee, price, driver_earning, trips, total, route, notes)
      VALUES (?,?,?,?,?,?,?, ?,?,?,?, ?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?)`).run(
      code, user.id, q.service, q.pickup.name, q.pickup.address, q.pickup.lat, q.pickup.lng,
      q.destination.name, q.destination.address, q.destination.lat, q.destination.lng,
      q.days.join(','), q.goTime, q.returnTime, q.startDate, q.endDate, q.distanceKm, q.etaMin,
      q.fare, q.discount, q.appFee, q.price, q.driverEarning, q.tripCount, q.total, q.route ? JSON.stringify(q.route) : null, q.notes);
    const cid = Number(r.lastInsertRowid);
    const ins = ctx.db.prepare('INSERT INTO commute_trips (commute_id, leg, trip_date, scheduled_at, price) VALUES (?,?,?,?,?)');
    for (const t of q.trips) ins.run(cid, t.leg, t.date, t.scheduledAt, q.price);
    postTx(user.id, 'subscription', -q.total, `Antar-jemput rutin ${q.tripCount} perjalanan`, code);
    return cid;
  });
  emitToUser(user.id, 'wallet:update', {});
  emitAdmins('commute:update', { id });
  return commuteDetail(id, user);
}

const TRIP_STATUS = { completed: 'completed', cancelled: 'refunded', no_driver: 'refunded', incident: 'refunded', stopped: 'refunded' };

function tripView(t) {
  const out = { id: t.id, leg: t.leg, date: t.trip_date, scheduledAt: t.scheduled_at, price: t.price, status: t.status, orderId: t.order_id, note: t.note };
  if (t.order_id) {
    const o = ctx.db.prepare('SELECT status, code FROM orders WHERE id = ?').get(t.order_id);
    out.orderStatus = o?.status;
    out.orderCode = o?.code;
    out.status = TRIP_STATUS[o?.status] || 'ongoing';
  }
  return out;
}

export function serializeCommute(c, { trips = false, withUser = false } = {}) {
  const db = ctx.db;
  const rows = db.prepare('SELECT * FROM commute_trips WHERE commute_id = ? ORDER BY scheduled_at').all(c.id).map(tripView);
  const count = (st) => rows.filter((t) => st.includes(t.status)).length;
  let driver = null;
  if (c.preferred_driver_id) {
    const u = db.prepare('SELECT id, name FROM users WHERE id = ?').get(c.preferred_driver_id);
    const d = db.prepare('SELECT * FROM drivers WHERE user_id = ?').get(c.preferred_driver_id);
    if (u && d) { const pd = publicDriver(d); driver = { id: u.id, name: u.name, vehicleName: pd.vehicleName, plate: pd.plate, rating: pd.rating }; }
  }
  const next = rows.find((t) => ['scheduled', 'ongoing'].includes(t.status));
  const out = {
    id: c.id, code: c.code, service: c.service, serviceName: SERVICES[c.service]?.name, status: c.status,
    pickup: { name: c.pickup_name, address: c.pickup_address, lat: c.pickup_lat, lng: c.pickup_lng },
    destination: { name: c.dest_name, address: c.dest_address, lat: c.dest_lat, lng: c.dest_lng },
    days: c.days.split(',').map(Number), goTime: c.go_time, returnTime: c.return_time, startDate: c.start_date, endDate: c.end_date,
    distanceKm: c.distance_km, etaMin: c.eta_min, fare: c.fare, discount: c.discount, appFee: c.app_fee, price: c.price,
    trips: c.trips, total: c.total, notes: c.notes, createdAt: c.created_at, regularDriver: driver,
    stats: { completed: count(['completed']), upcoming: count(['scheduled', 'ongoing']), refunded: count(['skipped', 'failed', 'cancelled', 'refunded']) },
    nextTrip: next || null,
  };
  if (trips) { out.tripList = rows; out.route = c.route ? JSON.parse(c.route) : null; }
  if (withUser) out.customer = db.prepare('SELECT id, name, phone FROM users WHERE id = ?').get(c.user_id) || null;
  return out;
}

function commuteRow(id, user) {
  const c = ctx.db.prepare('SELECT * FROM commutes WHERE id = ?').get(id);
  if (!c) throw notFound('Langganan antar-jemput tidak ditemukan');
  if (user && user.role !== 'admin' && c.user_id !== user.id) throw notFound('Langganan antar-jemput tidak ditemukan');
  return c;
}

export function commuteDetail(id, user) {
  return serializeCommute(commuteRow(id, user), { trips: true, withUser: user?.role === 'admin' });
}

export function listCommutes(userId) {
  return ctx.db.prepare('SELECT * FROM commutes WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId).map((c) => serializeCommute(c));
}

function refundTrip(c, t, status, note) {
  const u = ctx.db.prepare(`UPDATE commute_trips SET status = ?, note = ? WHERE id = ? AND status = 'scheduled'`).run(status, note, t.id);
  if (u.changes !== 1) return 0;
  postTx(c.user_id, 'refund', t.price, `Refund antar-jemput ${t.trip_date} (${t.leg === 'go' ? 'berangkat' : 'pulang'})`, c.code);
  return t.price;
}

export function skipTrip(user, commuteId, tripId) {
  const c = commuteRow(commuteId, user);
  if (c.status !== 'active') throw conflict('Langganan sudah tidak aktif');
  const t = ctx.db.prepare('SELECT * FROM commute_trips WHERE id = ? AND commute_id = ?').get(tripId, c.id);
  if (!t) throw notFound('Jadwal tidak ditemukan');
  if (t.status !== 'scheduled') throw conflict('Driver sudah dicarikan untuk jadwal ini. Batalkan lewat halaman pesanan.');
  tx(ctx.db, () => { if (!refundTrip(c, t, 'skipped', 'Dilewati pelanggan')) throw conflict('Status jadwal berubah, coba lagi'); });
  emitToUser(c.user_id, 'wallet:update', {});
  return commuteDetail(c.id, user);
}

/** Cancel the remaining schedule: every trip not yet dispatched is refunded. */
export function cancelCommute(commuteId, user, reason) {
  const c = commuteRow(commuteId, user);
  if (c.status !== 'active') throw conflict('Langganan sudah tidak aktif');
  const byAdmin = user.role === 'admin';
  let refunded = 0;
  tx(ctx.db, () => {
    for (const t of ctx.db.prepare(`SELECT * FROM commute_trips WHERE commute_id = ? AND status = 'scheduled'`).all(c.id)) {
      refunded += refundTrip(c, t, 'cancelled', byAdmin ? 'Dibatalkan admin' : 'Langganan dihentikan');
    }
    ctx.db.prepare(`UPDATE commutes SET status = 'cancelled' WHERE id = ?`).run(c.id);
    if (byAdmin) audit(user.id, 'commute.cancel', { id: c.id, refunded, reason: reason || null });
  });
  emitToUser(c.user_id, 'wallet:update', {});
  if (byAdmin) emitToUser(c.user_id, 'toast', { message: `Antar-jemput ${c.code} dihentikan oleh admin. ${rp(refunded)} dikembalikan ke saldo.` });
  emitAdmins('commute:update', { id: c.id });
  return { ...commuteDetail(c.id, user), refunded };
}

export function resetRegularDriver(user, commuteId) {
  const c = commuteRow(commuteId, user);
  if (user.role !== 'admin' && c.user_id !== user.id) throw forbidden();
  ctx.db.prepare('UPDATE commutes SET preferred_driver_id = NULL WHERE id = ?').run(c.id);
  return commuteDetail(c.id, user);
}

const fmtTime = (ms) => localNow(ms).time.replace(':', '.');

/** Turn due trips into orders (a few minutes before pickup) and close finished schedules. */
function dispatchDue() {
  const db = ctx.db;
  const leadMs = opts().commuteLeadMin * 60000;
  const now = Date.now();
  const due = db.prepare(`SELECT t.*, c.status AS c_status FROM commute_trips t JOIN commutes c ON c.id = t.commute_id
    WHERE t.status = 'scheduled' AND t.scheduled_at - ? <= ? ORDER BY t.scheduled_at`).all(leadMs, now);
  for (const t of due) {
    const c = db.prepare('SELECT * FROM commutes WHERE id = ?').get(t.commute_id);
    if (c.status !== 'active') continue;
    const leg = t.leg === 'go' ? 'berangkat' : 'pulang';
    if (now > t.scheduled_at + 30 * 60000) {
      tx(db, () => refundTrip(c, t, 'failed', 'Terlewat: sistem tidak sempat mencarikan driver'));
      emitToUser(c.user_id, 'toast', { message: `Jadwal ${leg} ${t.trip_date} terlewat, dana ${rp(t.price)} dikembalikan.` });
      emitToUser(c.user_id, 'wallet:update', {});
      continue;
    }
    const busy = db.prepare(`SELECT 1 FROM orders WHERE customer_id = ? AND service = ? AND status IN ('searching','accepted','arrived','on_trip')`).get(c.user_id, c.service);
    if (busy) {
      tx(db, () => refundTrip(c, t, 'failed', 'Masih ada pesanan lain yang berjalan'));
      emitToUser(c.user_id, 'toast', { message: `Jadwal ${leg} ${fmtTime(t.scheduled_at)} tidak dijalankan karena kamu masih punya pesanan ${SERVICES[c.service].name} yang berjalan. Dana dikembalikan.` });
      emitToUser(c.user_id, 'wallet:update', {});
      continue;
    }
    const go = t.leg === 'go';
    const a = { name: c.pickup_name, address: c.pickup_address, lat: c.pickup_lat, lng: c.pickup_lng };
    const b = { name: c.dest_name, address: c.dest_address, lat: c.dest_lat, lng: c.dest_lng };
    const route = c.route ? JSON.parse(c.route) : null;
    let orderId;
    tx(db, () => {
      const u = db.prepare(`UPDATE commute_trips SET status = 'ordered' WHERE id = ? AND status = 'scheduled'`).run(t.id);
      if (u.changes !== 1) return;
      orderId = createPrepaidOrder({
        customerId: c.user_id, service: c.service, pickup: go ? a : b, destination: go ? b : a,
        distanceKm: c.distance_km, etaMin: c.eta_min, fare: c.fare, appFee: c.app_fee, discount: c.discount, total: t.price,
        driverEarning: c.driver_earning, notes: c.notes, commuteTripId: t.id,
        meta: {
          ...(route ? { route: go ? route : [...route].reverse() } : {}),
          commute: { id: c.id, code: c.code, leg: t.leg, scheduledAt: t.scheduled_at },
          preferredDriverId: c.preferred_driver_id || undefined,
        },
      }, { searchTimeoutMs: leadMs + 10 * 60000 });
      db.prepare('UPDATE commute_trips SET order_id = ? WHERE id = ?').run(orderId, t.id);
    });
    if (orderId) emitToUser(c.user_id, 'toast', { message: `Antar-jemput: driver sedang dicarikan untuk jemput jam ${fmtTime(t.scheduled_at)}.` });
  }
  // A schedule ends once its period is over and nothing is left to run.
  const today = localNow().date;
  db.prepare(`UPDATE commutes SET status = 'ended' WHERE status = 'active' AND end_date < ?
    AND NOT EXISTS (SELECT 1 FROM commute_trips t WHERE t.commute_id = commutes.id AND t.status = 'scheduled')`).run(today);
}

// =====================================================================
// Worker
// =====================================================================
let timer = null;
export function subscriptionTick() {
  try { renewDue(); } catch (e) { console.error('[langganan] perpanjang:', e); }
  try { renewDriverSubs(); } catch (e) { console.error('[langganan] driver:', e); }
  try { dispatchDue(); } catch (e) { console.error('[langganan] antar-jemput:', e); }
}
export function startSubscriptionWorker() {
  stopSubscriptionWorker();
  subscriptionTick();
  timer = setInterval(subscriptionTick, ctx.config.subTickMs);
  timer.unref?.();
}
export function stopSubscriptionWorker() {
  clearInterval(timer);
  timer = null;
}
