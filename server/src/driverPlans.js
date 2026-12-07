/**
 * Langganan driver: the driver pays a daily/weekly fee from their wallet and in return the platform
 * takes a lower (usually 0%) commission on the fares of trips they accept while it is active.
 * The app fee still goes to the platform. Terms are copied at purchase so plan edits never change
 * what a driver already bought.
 */
import { ctx } from './ctx.js';
import { tx } from './db.js';
import { bad, conflict, int, notFound, str } from './errors.js';
import { SERVICES } from './pricing.js';
import { postTx } from './wallet.js';
import { emitToUser } from './realtime.js';
import { audit } from './settings.js';

const DAY = 86400000;
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const rp = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;
const enabled = () => !!ctx.settings?.subscription.driverPlansEnabled;
const ACTIVE = `status = 'active' AND ends_at > datetime('now')`;
export const VEHICLES = ['any', 'bike', 'car'];

export function serializeDriverPlan(p) {
  return { id: p.id, name: p.name, description: p.description, vehicle: p.vehicle, price: p.price, durationDays: p.duration_days,
    commissionPct: p.commission_pct, active: !!p.active };
}

export function serializeDriverSub(s, { withUser = false } = {}) {
  const out = { id: s.id, planId: s.plan_id, name: s.name, vehicle: s.vehicle, commissionPct: s.commission_pct, price: s.price,
    startsAt: s.starts_at, endsAt: s.ends_at, status: s.status, autoRenew: !!s.auto_renew, trips: s.trips, saved: s.saved, createdAt: s.created_at };
  if (withUser) out.user = ctx.db.prepare('SELECT id, name, phone FROM users WHERE id = ?').get(s.user_id) || null;
  return out;
}

function planInput(body, partial = false) {
  const o = {};
  const has = (k) => !partial || body[k] !== undefined;
  if (has('name')) o.name = str(body.name, 'Nama paket', { min: 3, max: 60 });
  if (has('description')) o.description = str(body.description, 'Deskripsi', { max: 200, optional: true });
  if (has('vehicle')) {
    if (!VEHICLES.includes(body.vehicle)) throw bad('Jenis kendaraan tidak valid');
    o.vehicle = body.vehicle;
  }
  if (has('price')) o.price = int(body.price, 'Harga paket', { min: 1000, max: 5_000_000 });
  if (has('durationDays')) o.duration_days = int(body.durationDays, 'Masa aktif (hari)', { min: 1, max: 90 });
  if (has('commissionPct')) o.commission_pct = int(body.commissionPct, 'Komisi selama langganan (%)', { min: 0, max: 50 });
  if (body.active !== undefined) o.active = body.active ? 1 : 0;
  return o;
}

export function createDriverPlan(body, user) {
  const p = planInput(body);
  if (p.commission_pct >= Math.round(ctx.config.commissionRate * 100)) throw bad('Komisi paket harus lebih rendah dari komisi normal');
  const id = Number(ctx.db.prepare(`INSERT INTO driver_plans (name, description, vehicle, price, duration_days, commission_pct, active)
    VALUES (?,?,?,?,?,?,?)`).run(p.name, p.description, p.vehicle, p.price, p.duration_days, p.commission_pct, p.active ?? 1).lastInsertRowid);
  audit(user?.id, 'driver_plan.create', { id, name: p.name, price: p.price, commissionPct: p.commission_pct });
  return serializeDriverPlan(ctx.db.prepare('SELECT * FROM driver_plans WHERE id = ?').get(id));
}

export function updateDriverPlan(id, body, user) {
  if (!ctx.db.prepare('SELECT id FROM driver_plans WHERE id = ?').get(id)) throw notFound('Paket tidak ditemukan');
  const p = planInput(body, true);
  const cols = Object.keys(p);
  if (cols.length) ctx.db.prepare(`UPDATE driver_plans SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => p[c] ?? null), id);
  audit(user?.id, 'driver_plan.update', { id, ...body });
  return serializeDriverPlan(ctx.db.prepare('SELECT * FROM driver_plans WHERE id = ?').get(id));
}

const vehicleOf = (driverId) => ctx.db.prepare('SELECT vehicle_type FROM drivers WHERE user_id = ?').get(driverId)?.vehicle_type;

/** Plans this driver can buy (matching their vehicle). */
export function plansFor(driverId) {
  if (!enabled()) return [];
  const v = vehicleOf(driverId);
  return ctx.db.prepare(`SELECT * FROM driver_plans WHERE active = 1 AND vehicle IN ('any', ?) ORDER BY price`).all(v).map(serializeDriverPlan);
}

export function activeDriverSub(driverId) {
  return ctx.db.prepare(`SELECT * FROM driver_subs WHERE user_id = ? AND ${ACTIVE} ORDER BY commission_pct, ends_at DESC LIMIT 1`).get(driverId) || null;
}

const roundEarning = (fare, pct) => Math.round((fare * (1 - pct / 100)) / 100) * 100;

/**
 * What this driver would earn on this order. With an active subscription the lower commission
 * applies; `bonus` is the extra compared with the normal earning stored on the order.
 */
export function earningFor(driverId, o) {
  const base = { earning: o.driver_earning, bonus: 0, sub: null };
  if (!o.fare || SERVICES[o.service]?.kind === 'digital') return base;
  const sub = activeDriverSub(driverId);
  if (!sub) return base;
  const earning = roundEarning(o.fare, sub.commission_pct);
  if (earning <= o.driver_earning) return base;
  return { earning, bonus: earning - o.driver_earning, sub };
}

/** Called inside the accept transaction: lock in the subscription earning on the order. */
export function applyDriverSub(orderRow, driverId) {
  const { earning, bonus, sub } = earningFor(driverId, orderRow);
  if (!sub) return;
  ctx.db.prepare('UPDATE orders SET driver_earning = ?, driver_sub_id = ?, sub_bonus = ? WHERE id = ?').run(earning, sub.id, bonus, orderRow.id);
}

/** Called when a trip completes: count it toward the subscription's savings. */
export function recordDriverSubTrip(o) {
  if (!o.driver_sub_id) return;
  ctx.db.prepare('UPDATE driver_subs SET trips = trips + 1, saved = saved + ? WHERE id = ?').run(o.sub_bonus || 0, o.driver_sub_id);
}

function startSub(driverId, plan, autoRenew, renewedFrom = null) {
  const now = Date.now();
  const id = Number(ctx.db.prepare(`INSERT INTO driver_subs (user_id, plan_id, name, vehicle, commission_pct, price, starts_at, ends_at, auto_renew, renewed_from)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(driverId, plan.id, plan.name, plan.vehicle, plan.commission_pct, plan.price,
    sqlTime(now), sqlTime(now + plan.duration_days * DAY), autoRenew ? 1 : 0, renewedFrom).lastInsertRowid);
  postTx(driverId, 'subscription', -plan.price, `${renewedFrom ? 'Perpanjang' : 'Beli'} langganan ${plan.name}`, `DSUB-${id}`);
  return id;
}

export function buyDriverPlan(user, planId, { autoRenew = false } = {}) {
  if (!enabled()) throw bad('Langganan driver sedang tidak tersedia');
  const plan = ctx.db.prepare('SELECT * FROM driver_plans WHERE id = ? AND active = 1').get(planId);
  if (!plan) throw notFound('Paket tidak ditemukan');
  if (plan.vehicle !== 'any' && plan.vehicle !== vehicleOf(user.id)) throw bad('Paket ini bukan untuk jenis kendaraanmu');
  if (activeDriverSub(user.id)) throw conflict('Kamu masih punya langganan aktif. Nyalakan perpanjang otomatis agar berlanjut saat berakhir.');
  const id = tx(ctx.db, () => startSub(user.id, plan, autoRenew));
  emitToUser(user.id, 'wallet:update', {});
  return serializeDriverSub(ctx.db.prepare('SELECT * FROM driver_subs WHERE id = ?').get(id));
}

export function setDriverAutoRenew(user, subId, on) {
  const s = ctx.db.prepare('SELECT * FROM driver_subs WHERE id = ? AND user_id = ?').get(subId, user.id);
  if (!s) throw notFound('Langganan tidak ditemukan');
  if (s.status !== 'active') throw conflict('Langganan sudah tidak aktif');
  ctx.db.prepare('UPDATE driver_subs SET auto_renew = ? WHERE id = ?').run(on ? 1 : 0, s.id);
  return serializeDriverSub(ctx.db.prepare('SELECT * FROM driver_subs WHERE id = ?').get(s.id));
}

/** Admin: stop a driver subscription now, optionally refunding part of the fee. */
export function cancelDriverSub(subId, refund, admin) {
  const s = ctx.db.prepare('SELECT * FROM driver_subs WHERE id = ?').get(subId);
  if (!s) throw notFound('Langganan tidak ditemukan');
  if (s.status !== 'active') throw conflict('Langganan sudah tidak aktif');
  const amount = int(refund ?? 0, 'Nominal refund', { min: 0, max: s.price });
  tx(ctx.db, () => {
    ctx.db.prepare(`UPDATE driver_subs SET status = 'cancelled', auto_renew = 0, ends_at = datetime('now') WHERE id = ?`).run(s.id);
    if (amount > 0) postTx(s.user_id, 'refund', amount, `Refund langganan ${s.name}`, `DSUB-${s.id}`);
    audit(admin?.id, 'driver_sub.cancel', { id: s.id, refund: amount });
  });
  emitToUser(s.user_id, 'toast', { message: `Langganan ${s.name} dihentikan oleh admin${amount ? `, ${rp(amount)} dikembalikan ke saldo` : ''}` });
  emitToUser(s.user_id, 'wallet:update', {});
  return serializeDriverSub(ctx.db.prepare('SELECT * FROM driver_subs WHERE id = ?').get(s.id), { withUser: true });
}

/** Expire ended driver subscriptions; renew those with auto-renew when the wallet allows. */
export function renewDriverSubs() {
  const due = ctx.db.prepare(`SELECT * FROM driver_subs WHERE status = 'active' AND ends_at <= datetime('now')`).all();
  for (const s of due) {
    let msg;
    try {
      tx(ctx.db, () => {
        ctx.db.prepare(`UPDATE driver_subs SET status = 'expired' WHERE id = ? AND status = 'active'`).run(s.id);
        if (!s.auto_renew) { msg = `Langganan ${s.name} sudah berakhir. Komisi kembali normal.`; return; }
        const plan = ctx.db.prepare('SELECT * FROM driver_plans WHERE id = ? AND active = 1').get(s.plan_id);
        if (!plan || !enabled()) { msg = `Langganan ${s.name} berakhir dan tidak bisa diperpanjang (paket sudah tidak dijual)`; return; }
        startSub(s.user_id, plan, true, s.id);
        msg = `Langganan ${plan.name} otomatis diperpanjang (${rp(plan.price)})`;
      });
    } catch (e) {
      ctx.db.prepare(`UPDATE driver_subs SET status = 'expired' WHERE id = ? AND status = 'active'`).run(s.id);
      msg = `Langganan ${s.name} berakhir. Perpanjang otomatis gagal: ${e.message}`;
    }
    emitToUser(s.user_id, 'toast', { message: msg });
    emitToUser(s.user_id, 'wallet:update', {});
  }
}

/** Driver app: plans, current subscription and history. */
export function driverSubState(driverId) {
  const cur = activeDriverSub(driverId);
  return {
    enabled: enabled(),
    normalCommissionPct: Math.round(ctx.config.commissionRate * 100),
    plans: plansFor(driverId),
    active: cur ? serializeDriverSub(cur) : null,
    history: ctx.db.prepare('SELECT * FROM driver_subs WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(driverId).map((s) => serializeDriverSub(s)),
  };
}
