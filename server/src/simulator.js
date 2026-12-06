/**
 * Development driver simulator: seeded "bot" drivers auto-accept offers and
 * drive to pickup/destination so the customer flow can be demoed end-to-end
 * without a second phone. Disable with SIMULATOR=0.
 */
import { ctx } from './ctx.js';
import { BOT_PHONES } from './seed.js';
import { assertOffer } from './matching.js';
import { acceptOrder, advanceOrder, getOrderRow } from './orders.js';
import { updateDriverLocation } from './drivers.js';
import { haversineKm } from './pricing.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let botIds = new Set();
let running = true;

export function startSimulator() {
  const rows = ctx.db.prepare(`SELECT id FROM users WHERE phone IN (${BOT_PHONES.map(() => '?').join(',')})`).all(...BOT_PHONES);
  botIds = new Set(rows.map((r) => r.id));
  running = true;
  ctx.db.prepare(`UPDATE drivers SET status = 'online' WHERE status = 'offline' AND user_id IN (${[...botIds].join(',') || 0})`).run();
  ctx.onEmit = (userId, event, data) => {
    if (event === 'order:offer' && botIds.has(userId)) handleOffer(userId, data.order.id).catch((e) => console.warn('[sim]', e.message));
  };
  // Resume bots that were mid-trip when the server restarted.
  for (const o of ctx.db.prepare(`SELECT * FROM orders WHERE status IN ('accepted','arrived','on_trip')`).all()) {
    if (botIds.has(o.driver_id)) drive(o.driver_id, o.id).catch(() => {});
  }
}

export function stopSimulator() { running = false; ctx.onEmit = null; }

async function handleOffer(driverId, orderId) {
  await sleep(2500);
  try { assertOffer(orderId, driverId); } catch { return; }
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(driverId);
  acceptOrder(orderId, user);
  await drive(driverId, orderId);
}

const alive = (orderId, driverId) => {
  const o = getOrderRow(orderId);
  return running && o && o.driver_id === driverId && ['accepted', 'arrived', 'on_trip'].includes(o.status) ? o : null;
};

async function moveTo(driverId, orderId, target) {
  const d = ctx.db.prepare('SELECT lat, lng FROM drivers WHERE user_id = ?').get(driverId);
  const km = haversineKm(d, target);
  const steps = Math.max(6, Math.min(25, Math.round(km * 4)));
  for (let i = 1; i <= steps; i++) {
    await sleep(1200);
    if (!alive(orderId, driverId)) return false;
    updateDriverLocation(driverId, { lat: d.lat + ((target.lat - d.lat) * i) / steps, lng: d.lng + ((target.lng - d.lng) * i) / steps });
  }
  return true;
}

async function drive(driverId, orderId) {
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(driverId);
  let o = alive(orderId, driverId);
  if (!o) return;
  if (o.status === 'accepted') {
    if (!(await moveTo(driverId, orderId, { lat: o.pickup_lat, lng: o.pickup_lng }))) return;
    advanceOrder(orderId, user, 'arrived');
    await sleep(3000);
  }
  if (!(o = alive(orderId, driverId))) return;
  if (o.status === 'arrived') advanceOrder(orderId, user, 'on_trip');
  if (!(await moveTo(driverId, orderId, { lat: o.dest_lat, lng: o.dest_lng }))) return;
  if (alive(orderId, driverId)) advanceOrder(orderId, user, 'completed');
}
