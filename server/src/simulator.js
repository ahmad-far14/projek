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

/** Points along a path, evenly spaced by distance, so the bot follows the planned road route. */
function samplePath(path, n) {
  const pts = path.map(([lat, lng]) => ({ lat, lng }));
  const seg = pts.slice(1).map((p, i) => haversineKm(pts[i], p));
  const total = seg.reduce((a, b) => a + b, 0);
  if (!total) return [pts[pts.length - 1]];
  const out = [];
  for (let k = 1; k <= n; k++) {
    let want = (total * k) / n, i = 0;
    while (i < seg.length - 1 && want > seg[i]) { want -= seg[i]; i++; }
    const f = seg[i] ? Math.min(1, want / seg[i]) : 1;
    out.push({ lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * f, lng: pts[i].lng + (pts[i + 1].lng - pts[i].lng) * f });
  }
  return out;
}

async function moveTo(driverId, orderId, target, route = null) {
  const d = ctx.db.prepare('SELECT lat, lng FROM drivers WHERE user_id = ?').get(driverId);
  const path = Array.isArray(route) && route.length >= 2 ? [[d.lat, d.lng], ...route, [target.lat, target.lng]] : [[d.lat, d.lng], [target.lat, target.lng]];
  const km = haversineKm(d, target);
  const steps = Math.max(6, Math.min(25, Math.round(km * 4)));
  for (const p of samplePath(path, steps)) {
    await sleep(1200);
    if (!alive(orderId, driverId)) return false;
    updateDriverLocation(driverId, p);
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
  if (o.status === 'arrived') advanceOrder(orderId, user, 'on_trip', { pin: o.pin });
  const route = JSON.parse(o.meta || '{}').route;
  if (!(await moveTo(driverId, orderId, { lat: o.dest_lat, lng: o.dest_lng }, route))) return;
  if (alive(orderId, driverId)) advanceOrder(orderId, user, 'completed');
}
