import crypto from 'node:crypto';
import { ctx } from './ctx.js';
import { tx } from './db.js';
import { bad, conflict, forbidden, notFound, int, oneOf, point, str, phone as phoneV } from './errors.js';
import { SERVICES, getService, haversineKm, computeFare, evaluatePromo } from './pricing.js';
import { routeBetween } from './routing.js';
import { postTx } from './wallet.js';
import { publicDriver } from './auth.js';
import { emitToUser, emitAdmins } from './realtime.js';
import { startMatching, stopMatching, onDriverAvailable } from './matching.js';
import { applyDriverSub, recordDriverSubTrip } from './driverPlans.js';
import { bestSubscription } from './subscriptions.js';

export const CANCELLABLE = ['searching', 'accepted', 'arrived'];
const FLOW = { accepted: 'arrived', arrived: 'on_trip', on_trip: 'completed' };
const TS_COL = { arrived: 'arrived_at', on_trip: 'started_at', completed: 'completed_at' };

export function newOrderCode() {
  return 'PJK' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
}

export function getOrderRow(id) {
  return ctx.db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
}

const LIVE = ['accepted', 'arrived', 'on_trip', 'incident'];

/**
 * Serialize an order for a viewer role ('customer' | 'driver' | 'admin').
 * Privacy: the trip PIN and share link go to the passenger only; phone numbers of the other
 * party are only revealed while the trip is live (admins always see everything).
 */
export function serializeOrder(o, viewer = 'admin') {
  if (!o) return null;
  const isAdmin = viewer === 'admin';
  const showPhones = isAdmin || LIVE.includes(o.status);
  const db = ctx.db;
  const svc = SERVICES[o.service];
  const out = {
    id: o.id,
    code: o.code,
    service: o.service,
    serviceName: svc?.name,
    kind: svc?.kind,
    status: o.status,
    pickup: o.pickup_lat != null ? { name: o.pickup_name, address: o.pickup_address, lat: o.pickup_lat, lng: o.pickup_lng } : null,
    destination: o.dest_lat != null ? { name: o.dest_name, address: o.dest_address, lat: o.dest_lat, lng: o.dest_lng } : null,
    distanceKm: o.distance_km,
    etaMin: o.eta_min,
    fare: o.fare,
    itemsTotal: o.items_total,
    appFee: o.app_fee,
    discount: o.discount,
    total: o.total,
    driverEarning: o.driver_earning,
    paymentMethod: o.payment_method,
    promoCode: o.promo_code,
    notes: o.notes,
    meta: JSON.parse(o.meta || '{}'),
    rating: o.rating,
    review: o.review,
    cancelReason: o.cancel_reason,
    createdAt: o.created_at,
    acceptedAt: o.accepted_at,
    arrivedAt: o.arrived_at,
    startedAt: o.started_at,
    completedAt: o.completed_at,
    cancelledAt: o.cancelled_at,
    hasPin: !!o.pin,
    subscription: o.subscription_id ? { id: o.subscription_id, name: db.prepare('SELECT name FROM subscriptions WHERE id = ?').get(o.subscription_id)?.name } : null,
    items: db.prepare('SELECT name, price, qty, note FROM order_items WHERE order_id = ?').all(o.id),
  };
  if (viewer === 'customer' || isAdmin) {
    out.pin = o.pin || null;
    out.shareToken = o.share_token || null;
  }
  if (viewer === 'driver' || isAdmin) {
    out.driverRating = o.driver_rating;
    out.subBonus = o.sub_bonus || 0;
    out.driverReview = o.driver_review;
  }
  const c = db.prepare('SELECT id, name, phone, rating_sum, rating_count FROM users WHERE id = ?').get(o.customer_id);
  out.customer = c ? {
    id: c.id, name: c.name, phone: showPhones || viewer === 'customer' ? c.phone : null,
    rating: c.rating_count ? Math.round((c.rating_sum / c.rating_count) * 10) / 10 : null, ratingCount: c.rating_count,
  } : null;
  if (o.driver_id) {
    const u = db.prepare('SELECT id, name, phone FROM users WHERE id = ?').get(o.driver_id);
    const d = db.prepare('SELECT * FROM drivers WHERE user_id = ?').get(o.driver_id);
    out.driver = u && d ? { id: u.id, name: u.name, phone: showPhones || viewer === 'driver' ? u.phone : null, ...publicDriver(d) } : null;
  } else out.driver = null;
  if (o.merchant_id) {
    const m = db.prepare('SELECT id, name, image, address FROM merchants WHERE id = ?').get(o.merchant_id);
    out.merchant = m || null;
  }
  return out;
}

/** Push the order to everyone involved, each with their own view. Returns the admin view. */
export function emitOrder(o) {
  emitToUser(o.customer_id, 'order:update', serializeOrder(o, 'customer'));
  if (o.driver_id) emitToUser(o.driver_id, 'order:update', serializeOrder(o, 'driver'));
  const data = serializeOrder(o, 'admin');
  emitAdmins('order:update', data);
  return data;
}

/** Build a price quote. Shared by /estimate and order creation so both always agree. */
export async function quote(customerId, body) {
  const serviceKey = String(body?.service || '');
  const svc = getService(serviceKey);
  if (svc.kind === 'digital') throw bad('Gunakan menu digital untuk layanan ini');
  if (svc.enabled === false) throw bad(`${svc.name} sedang tidak tersedia`);
  const db = ctx.db;

  let pickup;
  let merchant = null;
  const items = [];
  let itemsTotal = 0;

  if (svc.kind === 'merchant') {
    const mid = int(body.merchantId, 'Merchant', { min: 1 });
    merchant = db.prepare('SELECT * FROM merchants WHERE id = ?').get(mid);
    if (!merchant || merchant.category !== serviceKey) throw notFound('Merchant tidak ditemukan');
    if (!merchant.is_open) throw bad('Merchant sedang tutup');
    if (!Array.isArray(body.items) || body.items.length === 0) throw bad('Keranjang masih kosong');
    if (body.items.length > 50) throw bad('Terlalu banyak item');
    for (const it of body.items) {
      const pid = int(it?.productId, 'Produk', { min: 1 });
      const qty = int(it?.qty, 'Jumlah', { min: 1, max: 50 });
      const p = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?').get(pid, merchant.id);
      if (!p) throw bad('Produk tidak ditemukan di merchant ini');
      if (!p.is_available) throw bad(`${p.name} sedang habis`);
      const note = str(it.note, 'Catatan', { max: 120, optional: true });
      items.push({ productId: p.id, name: p.name, price: p.price, qty, note });
      itemsTotal += p.price * qty;
    }
    pickup = { name: merchant.name, address: merchant.address, lat: merchant.lat, lng: merchant.lng };
  } else {
    pickup = point(body.pickup, 'Lokasi jemput');
  }
  const destination = point(body.destination, svc.kind === 'transport' ? 'Tujuan' : 'Alamat pengantaran');

  const straight = haversineKm(pickup, destination);
  if (straight < 0.05) throw bad('Lokasi jemput dan tujuan terlalu dekat');
  if (straight > 60) throw bad('Jarak terlalu jauh (maksimal 60 km)');

  const route = await routeBetween(pickup, destination);
  const distanceKm = route.km;
  const { fare, eta: estEta } = computeFare(serviceKey, distanceKm);
  // OSRM durations are for cars; motorbikes weave through traffic a bit faster.
  const eta = route.min ? Math.ceil(route.min * (svc.vehicle === 'bike' ? 0.85 : 1)) + 3 : estEta;
  const appFee = ctx.config.appFee;
  const subtotal = fare + itemsTotal;

  let discount = 0;
  let promoCode = null;
  if (body.promoCode) {
    promoCode = String(body.promoCode).trim().toUpperCase();
    const promo = db.prepare('SELECT * FROM promos WHERE code = ?').get(promoCode);
    discount = evaluatePromo(promo, serviceKey, subtotal);
  }
  // Paket hemat applies automatically to the fare unless a promo code is used instead.
  let subscription = null;
  if (!promoCode && body.useSubscription !== false) {
    const best = bestSubscription(customerId, serviceKey, fare);
    if (best) { discount = best.discount; subscription = { id: best.sub.id, name: best.sub.name }; }
  }
  const total = subtotal + appFee - discount;
  const driverEarning = Math.round((fare * (1 - ctx.config.commissionRate)) / 100) * 100;

  return { service: serviceKey, serviceName: svc.name, vehicle: svc.vehicle, pickup, destination, merchant, items,
    distanceKm, etaMin: eta, fare, itemsTotal, appFee, discount, promoCode, subscription, total, driverEarning, route: route.geometry };
}

export async function createOrder(customer, body) {
  const q = await quote(customer.id, body);
  const svc = SERVICES[q.service];
  const paymentMethod = oneOf(body.paymentMethod || 'wallet', 'Metode pembayaran', ['wallet', 'cash']);
  const notes = str(body.notes, 'Catatan', { max: 250, optional: true });

  const meta = {};
  if (q.route) meta.route = q.route;
  if (svc.kind === 'delivery') {
    meta.senderName = customer.name;
    meta.recipientName = str(body.recipientName, 'Nama penerima', { max: 80 });
    meta.recipientPhone = phoneV(body.recipientPhone, 'No. HP penerima');
    meta.packageDesc = str(body.packageDesc, 'Isi paket', { max: 120 });
  }

  const db = ctx.db;
  const dup = db.prepare(
    `SELECT id FROM orders WHERE customer_id = ? AND service = ? AND status IN ('searching','accepted','arrived','on_trip')`
  ).get(customer.id, q.service);
  if (dup) throw conflict(`Kamu masih punya pesanan ${svc.name} yang sedang berjalan`);

  const code = newOrderCode();
  // Passenger tells the driver this PIN at pickup, proving the right person boards the right vehicle.
  const pin = svc.kind === 'transport' ? String(crypto.randomInt(0, 10000)).padStart(4, '0') : null;
  const shareToken = crypto.randomBytes(16).toString('hex');
  const orderId = tx(db, () => {
    const r = db.prepare(`INSERT INTO orders (code, service, customer_id, merchant_id, status,
      pickup_name, pickup_address, pickup_lat, pickup_lng, dest_name, dest_address, dest_lat, dest_lng,
      distance_km, eta_min, fare, items_total, app_fee, discount, total, driver_earning, payment_method, promo_code, notes, meta, pin, share_token, subscription_id)
      VALUES (?,?,?,?, 'searching', ?,?,?,?, ?,?,?,?, ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      code, q.service, customer.id, q.merchant?.id ?? null,
      q.pickup.name, q.pickup.address, q.pickup.lat, q.pickup.lng,
      q.destination.name, q.destination.address, q.destination.lat, q.destination.lng,
      q.distanceKm, q.etaMin, q.fare, q.itemsTotal, q.appFee, q.discount, q.total, q.driverEarning,
      paymentMethod, q.promoCode, notes, JSON.stringify(meta), pin, shareToken, q.subscription?.id ?? null);
    const id = Number(r.lastInsertRowid);
    if (q.subscription) {
      const u = db.prepare(`UPDATE subscriptions SET used = used + 1 WHERE id = ? AND status = 'active' AND ends_at > datetime('now')
        AND (quota IS NULL OR used < quota)`).run(q.subscription.id);
      if (u.changes !== 1) throw bad('Kuota paket hemat sudah habis');
    }
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, price, qty, note) VALUES (?,?,?,?,?,?)');
    for (const it of q.items) ins.run(id, it.productId, it.name, it.price, it.qty, it.note);
    if (q.promoCode) {
      const u = db.prepare('UPDATE promos SET used = used + 1 WHERE code = ? AND (quota IS NULL OR used < quota)').run(q.promoCode);
      if (u.changes !== 1) throw bad('Kuota promo sudah habis');
    }
    if (paymentMethod === 'wallet') postTx(customer.id, 'payment', -q.total, `Pembayaran ${svc.name}`, code);
    return id;
  });

  const order = getOrderRow(orderId);
  emitOrder(order);
  startMatching(orderId);
  return serializeOrder(order, 'customer');
}

/**
 * Create an order that was already paid for (an antar-jemput rutin trip). The trip price is the
 * order total, so the normal refund path (cancel / no driver / incident) returns it to the wallet.
 */
export function createPrepaidOrder(p, { searchTimeoutMs } = {}) {
  const db = ctx.db;
  const svc = SERVICES[p.service];
  const pin = svc.kind === 'transport' ? String(crypto.randomInt(0, 10000)).padStart(4, '0') : null;
  const r = db.prepare(`INSERT INTO orders (code, service, customer_id, status,
    pickup_name, pickup_address, pickup_lat, pickup_lng, dest_name, dest_address, dest_lat, dest_lng,
    distance_km, eta_min, fare, items_total, app_fee, discount, total, driver_earning, payment_method, notes, meta, pin, share_token, commute_trip_id)
    VALUES (?,?,?, 'searching', ?,?,?,?, ?,?,?,?, ?,?,?,0,?,?,?,?, 'wallet', ?,?,?,?,?)`).run(
    newOrderCode(), p.service, p.customerId,
    p.pickup.name, p.pickup.address, p.pickup.lat, p.pickup.lng,
    p.destination.name, p.destination.address, p.destination.lat, p.destination.lng,
    p.distanceKm, p.etaMin, p.fare, p.appFee, p.discount, p.total, p.driverEarning,
    p.notes ?? null, JSON.stringify(p.meta || {}), pin, crypto.randomBytes(16).toString('hex'), p.commuteTripId ?? null);
  const id = Number(r.lastInsertRowid);
  emitOrder(getOrderRow(id));
  startMatching(id, { timeoutMs: searchTimeoutMs });
  return id;
}

function releaseFunds(o, reason) {
  if (o.payment_method === 'wallet' && o.total > 0) postTx(o.customer_id, 'refund', o.total, `Pengembalian dana ${SERVICES[o.service].name}`, o.code);
  if (o.promo_code) ctx.db.prepare('UPDATE promos SET used = MAX(used - 1, 0) WHERE code = ?').run(o.promo_code);
  if (o.subscription_id) ctx.db.prepare('UPDATE subscriptions SET used = MAX(used - 1, 0) WHERE id = ?').run(o.subscription_id);
  if (o.driver_id) ctx.db.prepare(`UPDATE drivers SET status = 'online' WHERE user_id = ? AND status = 'busy'`).run(o.driver_id);
  ctx.db.prepare(`UPDATE orders SET cancel_reason = ?, cancelled_at = datetime('now') WHERE id = ?`).run(reason, o.id);
}

export function cancelByCustomer(orderId, customer, reason) {
  const o = getOrderRow(orderId);
  if (!o || o.customer_id !== customer.id) throw notFound('Pesanan tidak ditemukan');
  if (!CANCELLABLE.includes(o.status)) throw conflict('Pesanan sudah tidak bisa dibatalkan');
  tx(ctx.db, () => {
    const u = ctx.db.prepare(`UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = ?`).run(o.id, o.status);
    if (u.changes !== 1) throw conflict('Status pesanan berubah, coba lagi');
    releaseFunds(o, reason || 'Dibatalkan oleh pelanggan');
  });
  stopMatching(o.id);
  const updated = getOrderRow(o.id);
  emitOrder(updated);
  if (o.driver_id) {
    emitToUser(o.driver_id, 'order:cancelled', { orderId: o.id, reason: 'Pelanggan membatalkan pesanan' });
    onDriverAvailable();
  }
  return serializeOrder(updated, 'customer');
}

/** Called by the matcher when no driver could be found in time. */
export function expireOrder(orderId) {
  const o = getOrderRow(orderId);
  if (!o || o.status !== 'searching') return;
  tx(ctx.db, () => {
    const u = ctx.db.prepare(`UPDATE orders SET status = 'no_driver' WHERE id = ? AND status = 'searching'`).run(o.id);
    if (u.changes !== 1) return;
    releaseFunds(o, 'Tidak ada driver tersedia');
  });
  emitOrder(getOrderRow(o.id));
}

export function acceptOrder(orderId, driverUser) {
  const db = ctx.db;
  const d = db.prepare('SELECT * FROM drivers WHERE user_id = ?').get(driverUser.id);
  if (!d || d.status !== 'online') throw conflict('Kamu harus online dan tidak sedang membawa pesanan');
  tx(db, () => {
    const u = db.prepare(`UPDATE orders SET driver_id = ?, status = 'accepted', accepted_at = datetime('now')
      WHERE id = ? AND status = 'searching'`).run(driverUser.id, orderId);
    if (u.changes !== 1) throw conflict('Pesanan sudah diambil driver lain atau dibatalkan');
    applyDriverSub(getOrderRow(orderId), driverUser.id);
    db.prepare(`UPDATE drivers SET status = 'busy' WHERE user_id = ?`).run(driverUser.id);
  });
  stopMatching(orderId, { notifyDriver: false });
  emitOrder(getOrderRow(orderId));
  return serializeOrder(getOrderRow(orderId), 'driver');
}

function settle(o) {
  const svc = SERVICES[o.service].name;
  if (o.payment_method === 'wallet') {
    postTx(o.driver_id, 'earning', o.driver_earning, `Pendapatan ${svc}`, o.code);
  } else {
    // Driver collected `total` in cash; items go to the merchant; driver keeps their earning.
    const owed = o.total - o.items_total - o.driver_earning;
    if (owed > 0) postTx(o.driver_id, 'commission', -owed, `Potongan komisi & biaya aplikasi (tunai) ${svc}`, o.code, { allowNegative: true });
    else if (owed < 0) postTx(o.driver_id, 'earning', -owed, `Subsidi promo ${svc}`, o.code);
  }
}

export const PIN_MAX_ATTEMPTS = 5;

export function advanceOrder(orderId, driverUser, next, { pin } = {}) {
  const o = getOrderRow(orderId);
  if (!o || o.driver_id !== driverUser.id) throw notFound('Pesanan tidak ditemukan');
  if (FLOW[o.status] !== next) throw conflict('Urutan status tidak valid');
  if (next === 'on_trip' && o.pin) {
    if (o.pin_attempts >= PIN_MAX_ATTEMPTS) throw conflict('PIN salah terlalu sering. Pastikan penumpangnya benar, atau hubungi CS.');
    const given = String(pin ?? '').trim();
    if (!given) throw bad('Minta PIN 4 digit dari penumpang');
    const ok = given.length === o.pin.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(o.pin));
    if (!ok) {
      ctx.db.prepare('UPDATE orders SET pin_attempts = pin_attempts + 1 WHERE id = ?').run(o.id);
      const left = PIN_MAX_ATTEMPTS - o.pin_attempts - 1;
      if (left <= 0) {
        emitToUser(o.customer_id, 'toast', { message: 'Driver salah memasukkan PIN berkali-kali. Jangan naik jika kendaraan/driver tidak sesuai aplikasi.' });
        emitAdmins('safety:pin_failed', { orderId: o.id, code: o.code });
      }
      throw bad(left > 0 ? `PIN salah. Sisa ${left} percobaan.` : 'PIN salah terlalu sering.');
    }
  }
  tx(ctx.db, () => {
    const u = ctx.db.prepare(`UPDATE orders SET status = ?, ${TS_COL[next]} = datetime('now') WHERE id = ? AND status = ?`).run(next, o.id, o.status);
    if (u.changes !== 1) throw conflict('Status pesanan berubah, coba lagi');
    if (next === 'completed') {
      settle(o);
      recordDriverSubTrip(o);
      ctx.db.prepare(`UPDATE drivers SET status = 'online', trips = trips + 1 WHERE user_id = ?`).run(o.driver_id);
      // Antar-jemput rutin: the first driver who completes a trip becomes the regular driver.
      if (o.commute_trip_id) ctx.db.prepare(`UPDATE commutes SET preferred_driver_id = COALESCE(preferred_driver_id, ?)
        WHERE id = (SELECT commute_id FROM commute_trips WHERE id = ?)`).run(o.driver_id, o.commute_trip_id);
    }
  });
  emitOrder(getOrderRow(o.id));
  if (next === 'completed') onDriverAvailable();
  return serializeOrder(getOrderRow(o.id), 'driver');
}

/**
 * Freeze a live trip after an accident/emergency: no settlement, passenger refunded, driver taken
 * off dispatch until an admin resolves the incident.
 */
export function freezeOrder(orderId, reason) {
  const o = getOrderRow(orderId);
  if (!o || !['accepted', 'arrived', 'on_trip'].includes(o.status)) return false;
  tx(ctx.db, () => {
    const u = ctx.db.prepare(`UPDATE orders SET status = 'incident' WHERE id = ? AND status = ?`).run(o.id, o.status);
    if (u.changes !== 1) throw conflict('Status pesanan berubah, coba lagi');
    releaseFunds(o, reason);
    ctx.db.prepare(`UPDATE drivers SET status = 'offline' WHERE user_id = ?`).run(o.driver_id);
  });
  emitOrder(getOrderRow(o.id));
  return true;
}

/** Driver ends a trip early because of a problem passenger (unsafe behaviour, harassment, etc). */
export function stopByDriver(orderId, driverUser, reason) {
  const o = getOrderRow(orderId);
  if (!o || o.driver_id !== driverUser.id) throw notFound('Pesanan tidak ditemukan');
  if (!['accepted', 'arrived', 'on_trip'].includes(o.status)) throw conflict('Pesanan tidak sedang berjalan');
  tx(ctx.db, () => {
    const u = ctx.db.prepare(`UPDATE orders SET status = 'stopped' WHERE id = ? AND status = ?`).run(o.id, o.status);
    if (u.changes !== 1) throw conflict('Status pesanan berubah, coba lagi');
    releaseFunds(o, `Dihentikan driver: ${reason}`);
  });
  emitOrder(getOrderRow(o.id));
  emitToUser(o.customer_id, 'toast', { message: 'Perjalanan dihentikan oleh driver. Dana dikembalikan; tim kami akan meninjau laporan ini.' });
  onDriverAvailable();
  return serializeOrder(getOrderRow(o.id), 'driver');
}

/** Driver rates the passenger (two-way rating). */
export function rateCustomer(orderId, driverUser, body) {
  const o = getOrderRow(orderId);
  if (!o || o.driver_id !== driverUser.id) throw notFound('Pesanan tidak ditemukan');
  if (o.status !== 'completed') throw conflict('Pesanan belum selesai');
  if (o.driver_rating) throw conflict('Penumpang sudah dinilai');
  const rating = int(body.rating, 'Rating', { min: 1, max: 5 });
  const review = str(body.review, 'Ulasan', { max: 300, optional: true });
  tx(ctx.db, () => {
    ctx.db.prepare('UPDATE orders SET driver_rating = ?, driver_review = ? WHERE id = ?').run(rating, review, o.id);
    ctx.db.prepare('UPDATE users SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE id = ?').run(rating, o.customer_id);
  });
  return serializeOrder(getOrderRow(o.id), 'driver');
}

export function cancelByDriver(orderId, driverUser) {
  const o = getOrderRow(orderId);
  if (!o || o.driver_id !== driverUser.id) throw notFound('Pesanan tidak ditemukan');
  if (!['accepted', 'arrived'].includes(o.status)) throw conflict('Pesanan sudah dalam perjalanan, tidak bisa dibatalkan');
  tx(ctx.db, () => {
    ctx.db.prepare(`UPDATE orders SET status = 'searching', driver_id = NULL, accepted_at = NULL, arrived_at = NULL WHERE id = ?`).run(o.id);
    ctx.db.prepare(`UPDATE drivers SET status = 'online' WHERE user_id = ?`).run(driverUser.id);
  });
  const updated = getOrderRow(o.id);
  emitOrder(updated);
  emitToUser(o.customer_id, 'toast', { message: 'Driver membatalkan. Kami carikan driver lain ya.' });
  startMatching(o.id, { exclude: [driverUser.id] });
  return serializeOrder(updated, 'driver');
}

export function rateOrder(orderId, customer, body) {
  const o = getOrderRow(orderId);
  if (!o || o.customer_id !== customer.id) throw notFound('Pesanan tidak ditemukan');
  if (o.status !== 'completed' || !o.driver_id) throw conflict('Pesanan belum selesai');
  if (o.rating) throw conflict('Pesanan sudah dinilai');
  const rating = int(body.rating, 'Rating', { min: 1, max: 5 });
  const review = str(body.review, 'Ulasan', { max: 300, optional: true });
  tx(ctx.db, () => {
    ctx.db.prepare('UPDATE orders SET rating = ?, review = ? WHERE id = ?').run(rating, review, o.id);
    ctx.db.prepare('UPDATE drivers SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE user_id = ?').run(rating, o.driver_id);
  });
  emitOrder(getOrderRow(o.id));
  return serializeOrder(getOrderRow(o.id), 'customer');
}

export function assertParticipant(o, user) {
  if (!o) throw notFound('Pesanan tidak ditemukan');
  if (user.role === 'admin') return;
  if (o.customer_id !== user.id && o.driver_id !== user.id) throw forbidden();
}
