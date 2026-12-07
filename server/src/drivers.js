import { ctx } from './ctx.js';
import { bad } from './errors.js';
import { emitToUser, emitAdmins } from './realtime.js';
import { onDriverLocation } from './safety.js';

export const ACTIVE_STATUSES = ['accepted', 'arrived', 'on_trip'];

export function activeOrderForDriver(driverId) {
  return ctx.db.prepare(
    `SELECT * FROM orders WHERE driver_id = ? AND status IN ('accepted','arrived','on_trip') ORDER BY id DESC LIMIT 1`
  ).get(driverId);
}

export function updateDriverLocation(driverId, p) {
  const lat = Number(p?.lat);
  const lng = Number(p?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw bad('Lokasi tidak valid');
  ctx.db.prepare(`UPDATE drivers SET lat = ?, lng = ?, location_at = datetime('now') WHERE user_id = ?`).run(lat, lng, driverId);
  const order = activeOrderForDriver(driverId);
  if (order) {
    emitToUser(order.customer_id, 'driver:location', { orderId: order.id, lat, lng });
    onDriverLocation(order, lat, lng);
  }
  const d = ctx.db.prepare('SELECT status FROM drivers WHERE user_id = ?').get(driverId);
  emitAdmins('driver:location', { driverId, lat, lng, status: d?.status });
}
