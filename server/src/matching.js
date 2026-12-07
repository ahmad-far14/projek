/**
 * Dispatch engine: offers a "searching" order to the nearest eligible online driver,
 * one driver at a time, with a response timeout. Falls through to the next driver on
 * reject/timeout and gives up after searchTimeoutMs (order -> no_driver, refunded).
 */
import { ctx } from './ctx.js';
import { SERVICES, haversineKm } from './pricing.js';
import { emitToUser } from './realtime.js';
import { conflict } from './errors.js';
import { earningFor } from './driverPlans.js';
import { expireOrder, getOrderRow, serializeOrder } from './orders.js';

const searches = new Map(); // orderId -> { tried:Set, exclude:Set, current, retryTimer, startedAt }

export function startMatching(orderId, { exclude = [], timeoutMs } = {}) {
  if (searches.has(orderId)) return;
  searches.set(orderId, { tried: new Set(), exclude: new Set(exclude), current: null, retryTimer: null, startedAt: Date.now(),
    timeoutMs: timeoutMs || ctx.config.searchTimeoutMs });
  tryNext(orderId);
}

function offeredDriverIds() {
  const s = new Set();
  for (const v of searches.values()) if (v.current) s.add(v.current.driverId);
  return s;
}

export function findCandidates(order, skip = new Set()) {
  const svc = SERVICES[order.service];
  const rows = ctx.db.prepare(
    `SELECT d.*, u.name FROM drivers d JOIN users u ON u.id = d.user_id
     WHERE d.status = 'online' AND d.approved = 1 AND u.is_active = 1 AND d.vehicle_type = ? AND d.lat IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.a_id = ? AND b.b_id = d.user_id) OR (b.b_id = ? AND b.a_id = d.user_id))`
  ).all(svc.vehicle, order.customer_id, order.customer_id);
  const pickup = { lat: order.pickup_lat, lng: order.pickup_lng };
  // Antar-jemput rutin: the customer's regular driver is asked first when available nearby.
  let preferred = null;
  try { preferred = JSON.parse(order.meta || '{}').preferredDriverId ?? null; } catch { /* ignore */ }
  return rows
    .filter((d) => !skip.has(d.user_id))
    .map((d) => ({ ...d, distanceKm: haversineKm(pickup, { lat: d.lat, lng: d.lng }) }))
    .filter((d) => d.distanceKm <= ctx.config.searchRadiusKm)
    .sort((a, b) => (b.user_id === preferred) - (a.user_id === preferred) || a.distanceKm - b.distanceKm);
}

function tryNext(orderId) {
  const s = searches.get(orderId);
  if (!s) return;
  clearTimeout(s.retryTimer);
  s.retryTimer = null;
  const order = getOrderRow(orderId);
  if (!order || order.status !== 'searching') return stopMatching(orderId);

  if (Date.now() - s.startedAt >= s.timeoutMs) {
    stopMatching(orderId);
    expireOrder(orderId);
    return;
  }

  const skip = new Set([...s.tried, ...s.exclude, ...offeredDriverIds()]);
  const cands = findCandidates(order, skip);
  if (!cands.length) {
    // Everyone nearby has been asked: start a new round after a short pause.
    s.tried.clear();
    const remaining = s.timeoutMs - (Date.now() - s.startedAt);
    s.retryTimer = setTimeout(() => tryNext(orderId), Math.max(10, Math.min(ctx.config.retryMs, remaining)));
    return;
  }
  const d = cands[0];
  s.tried.add(d.user_id);
  const expiresAt = Date.now() + ctx.config.offerTimeoutMs;
  s.current = {
    driverId: d.user_id,
    expiresAt,
    distanceKm: Math.round(d.distanceKm * 10) / 10,
    timer: setTimeout(() => {
      if (s.current?.driverId === d.user_id) {
        emitToUser(d.user_id, 'order:offer_cancelled', { orderId, reason: 'timeout' });
        s.current = null;
        tryNext(orderId);
      }
    }, ctx.config.offerTimeoutMs),
  };
  emitToUser(d.user_id, 'order:offer', offerPayload(orderId, s.current));
}

function offerPayload(orderId, cur) {
  const row = getOrderRow(orderId);
  const order = serializeOrder(row, 'driver');
  // Subscribed drivers see what they will actually earn (lower commission).
  const e = earningFor(cur.driverId, row);
  if (e.sub) Object.assign(order, { driverEarning: e.earning, subBonus: e.bonus });
  return { order, expiresAt: cur.expiresAt, timeoutMs: ctx.config.offerTimeoutMs, distanceToPickupKm: cur.distanceKm };
}

export function getOfferForDriver(driverId) {
  for (const [orderId, s] of searches) {
    if (s.current?.driverId === driverId) return offerPayload(orderId, s.current);
  }
  return null;
}

export function assertOffer(orderId, driverId) {
  const s = searches.get(orderId);
  if (!s || s.current?.driverId !== driverId) throw conflict('Penawaran sudah kedaluwarsa');
}

export function rejectOffer(orderId, driverId) {
  assertOffer(orderId, driverId);
  const s = searches.get(orderId);
  clearTimeout(s.current.timer);
  s.current = null;
  tryNext(orderId);
}

export function stopMatching(orderId, { notifyDriver = true } = {}) {
  const s = searches.get(orderId);
  if (!s) return;
  clearTimeout(s.retryTimer);
  if (s.current) {
    clearTimeout(s.current.timer);
    if (notifyDriver) emitToUser(s.current.driverId, 'order:offer_cancelled', { orderId, reason: 'closed' });
  }
  searches.delete(orderId);
}

/** A driver just came online / became free: wake idle searches immediately. */
export function onDriverAvailable() {
  for (const [orderId, s] of searches) if (!s.current) tryNext(orderId);
}

export function resumeSearches() {
  for (const { id, commute_trip_id: trip } of ctx.db.prepare(`SELECT id, commute_trip_id FROM orders WHERE status = 'searching'`).all()) {
    startMatching(id, trip ? { timeoutMs: (ctx.settings.subscription.commuteLeadMin + 10) * 60000 } : {});
  }
}

export function shutdownMatching() {
  for (const id of [...searches.keys()]) stopMatching(id, { notifyDriver: false });
}
