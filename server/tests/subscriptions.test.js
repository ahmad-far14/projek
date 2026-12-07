import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as ioc } from 'socket.io-client';
import { createServer } from '../src/index.js';
import { ctx } from '../src/ctx.js';
import { DEMO, DEMO_PASSWORD } from '../src/seed.js';
import { subscriptionTick, localNow, addDays } from '../src/subscriptions.js';

let srv, base;
const sockets = [];

async function api(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}
const login = async (phone) => (await api('/api/auth/login', { method: 'POST', body: { phone, password: DEMO_PASSWORD } })).data;
function connect(token) {
  const s = ioc(base, { auth: { token }, transports: ['websocket'] });
  sockets.push(s);
  return new Promise((res, rej) => { s.on('connect', () => res(s)); s.on('connect_error', rej); });
}
const once = (s, ev, pred = () => true, ms = 5000) => new Promise((res, rej) => {
  const t = setTimeout(() => { s.off(ev, h); rej(new Error(`timeout waiting ${ev}`)); }, ms);
  function h(d) { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } }
  s.on(ev, h);
});
const balance = (id) => ctx.db.prepare('SELECT balance FROM users WHERE id = ?').get(id).balance;

const HOME = { name: 'Rumah', address: 'Menteng', lat: -6.2010, lng: 106.8440 };
const SCHOOL = { name: 'Sekolah', address: 'Cikini', lat: -6.1900, lng: 106.8390 };

let R, A, C, D, dSock;

before(async () => {
  srv = await createServer({ dbFile: ':memory:', offerTimeoutMs: 1500, searchTimeoutMs: 3000, retryMs: 200, simulator: false,
    jwtSecret: 'test-secret', subTickMs: 3600000 });
  base = `http://localhost:${await srv.listen(0)}`;
  ctx.db.prepare(`UPDATE drivers SET status = 'offline'`).run();
  R = await login(DEMO.root);
  A = await login(DEMO.admin);
  C = await login(DEMO.customer);
  D = await login(DEMO.driverBike);
  dSock = await connect(D.token);
});

after(async () => {
  for (const s of sockets) s.close();
  await srv.close();
});

test('root: settings, theme, tariffs, admins and audit log', async () => {
  assert.equal(R.user.isRoot, true);
  assert.equal(A.user.isRoot, false);
  // Public settings need no login.
  const pub = await api('/api/settings');
  assert.equal(pub.data.brand.name, 'Projek');
  assert.equal(pub.data.theme.primary, '#00a82d');

  // Only root may open the root menu.
  assert.equal((await api('/api/root/settings', { token: A.token })).status, 403);
  assert.equal((await api('/api/root/settings', { token: C.token })).status, 403);
  assert.equal((await api('/api/root/settings', { token: R.token })).status, 200);

  // Theme: a preset sets its colours; invalid input is rejected.
  const rSock = await connect(R.token);
  const pushed = once(rSock, 'settings:update');
  let t = await api('/api/root/settings/theme', { token: R.token, method: 'PATCH', body: { preset: 'laut' } });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal((await pushed).theme.primary, '#1e6fe8');
  assert.equal((await api('/api/root/settings/theme', { token: R.token, method: 'PATCH', body: { primary: 'red' } })).status, 400);
  assert.equal((await api('/api/root/settings/theme', { token: R.token, method: 'PATCH', body: { mode: 'neon' } })).status, 400);
  t = await api('/api/root/settings/theme', { token: R.token, method: 'PATCH', body: { preset: 'custom', primary: '#AA00FF', mode: 'dark', radius: 'round' } });
  assert.equal(t.data.settings.theme.primary, '#aa00ff');
  const brand = await api('/api/root/settings/brand', { token: R.token, method: 'PATCH', body: { name: 'OjekKu', tagline: 'Antar jemput aman' } });
  assert.equal(brand.status, 200);
  assert.equal((await api('/api/root/settings/brand', { token: R.token, method: 'PATCH', body: { logo: 'data:image/svg+xml;base64,PHN2Zz4=' } })).status, 400);
  const manifest = await (await fetch(`${base}/manifest.webmanifest`)).json();
  assert.equal(manifest.short_name, 'OjekKu');
  assert.equal(manifest.theme_color, '#aa00ff');
  assert.equal((await api('/api/settings')).data.theme.mode, 'dark');

  // Fees & tariffs change prices immediately.
  const before1 = (await api('/api/orders/estimate', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: SCHOOL } })).data[0];
  await api('/api/root/settings/fees', { token: R.token, method: 'PATCH', body: { appFee: 1000, commissionPct: 10 } });
  await api('/api/root/settings/services', { token: R.token, method: 'PATCH', body: { ride: { min: 12000 } } });
  const after1 = (await api('/api/orders/estimate', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: SCHOOL } })).data[0];
  assert.equal(after1.appFee, 1000);
  assert.equal(after1.fare, Math.max(12000, before1.fare));
  assert.equal((await api('/api/root/settings/services', { token: R.token, method: 'PATCH', body: { ride: { base: 20000 } } })).status, 400, 'min below base');
  await api('/api/root/settings/services', { token: R.token, method: 'PATCH', body: { car: { enabled: false } } });
  const off = await api('/api/orders/estimate', { token: C.token, method: 'POST', body: { service: 'car', pickup: HOME, destination: SCHOOL } });
  assert.equal(off.status, 400);
  assert.match(off.data.error, /tidak tersedia/);
  assert.equal((await api('/api/settings')).data.services.car, false);
  // Reset restores defaults.
  await api('/api/root/settings/services', { token: R.token, method: 'DELETE' });
  await api('/api/root/settings/fees', { token: R.token, method: 'DELETE' });
  await api('/api/root/settings/theme', { token: R.token, method: 'DELETE' });
  await api('/api/root/settings/brand', { token: R.token, method: 'DELETE' });
  assert.equal((await api('/api/settings')).data.services.car, true);
  assert.equal((await api('/api/settings')).data.brand.name, 'Projek');

  // Admin accounts: root creates & manages them; admins can't touch admin accounts.
  const weak = await api('/api/root/admins', { token: R.token, method: 'POST', body: { name: 'Ops', phone: '081155550000', password: 'short' } });
  assert.equal(weak.status, 400);
  const na = await api('/api/root/admins', { token: R.token, method: 'POST', body: { name: 'Ops', phone: '081155550000', password: 'kata-sandi-ops' } });
  assert.equal(na.status, 201);
  assert.equal(na.data.isRoot, false);
  assert.equal((await api(`/api/admin/users/${na.data.id}`, { token: A.token, method: 'PATCH', body: { isActive: false } })).status, 403);
  assert.equal((await api(`/api/root/admins/${R.user.id}`, { token: R.token, method: 'PATCH', body: { isRoot: false } })).status, 400);
  const off2 = await api(`/api/root/admins/${na.data.id}`, { token: R.token, method: 'PATCH', body: { isActive: false } });
  assert.equal(off2.data.isActive, false);
  assert.equal((await api('/api/auth/login', { method: 'POST', body: { phone: '081155550000', password: 'kata-sandi-ops' } })).status, 400);

  const log = (await api('/api/root/audit', { token: R.token })).data;
  for (const action of ['settings.theme', 'settings.fees', 'admin.create', 'admin.update']) assert.ok(log.some((l) => l.action === action), action);
  assert.ok(!JSON.stringify(log).includes('kata-sandi-ops'), 'passwords never logged');
});

test('paket hemat: buy, auto discount, quota, refund on cancel, promo instead, auto-renew', async () => {
  const bad = await api('/api/admin/subscriptions/plans', { token: A.token, method: 'POST', body: { name: 'X', services: ['pulsa'], price: 1000, durationDays: 30, discountType: 'percent', discountValue: 10 } });
  assert.equal(bad.status, 400);
  const plan = (await api('/api/admin/subscriptions/plans', { token: A.token, method: 'POST', body: {
    name: 'Hemat Ojek', description: '50% s.d. Rp5.000, 2x', services: ['ride'], price: 15000, durationDays: 30,
    discountType: 'percent', discountValue: 50, maxDiscount: 5000, quota: 2 } })).data;
  assert.equal(plan.quota, 2);

  const list = await api('/api/subscriptions', { token: C.token });
  assert.ok(list.data.plans.some((p) => p.id === plan.id));
  const b0 = balance(C.user.id);
  const sub = await api(`/api/subscriptions/plans/${plan.id}/buy`, { token: C.token, method: 'POST', body: { autoRenew: true } });
  assert.equal(sub.status, 201, JSON.stringify(sub.data));
  assert.equal(balance(C.user.id), b0 - 15000);
  assert.equal((await api(`/api/subscriptions/plans/${plan.id}/buy`, { token: C.token, method: 'POST', body: {} })).status, 409);

  // Estimate applies the plan automatically, only for covered services.
  const est = (await api('/api/orders/estimate', { token: C.token, method: 'POST', body: { services: ['ride', 'car'], pickup: HOME, destination: SCHOOL } })).data;
  const ride = est.find((e) => e.service === 'ride');
  assert.equal(ride.subscription.name, 'Hemat Ojek');
  assert.equal(ride.discount, Math.min(5000, Math.floor(ride.fare / 2)));
  assert.equal(est.find((e) => e.service === 'car').subscription, null);

  // Order consumes quota; cancelling gives it back.
  const o1 = (await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: SCHOOL, paymentMethod: 'wallet' } })).data;
  assert.equal(o1.subscription.name, 'Hemat Ojek');
  assert.equal(o1.total, ride.total);
  const used = () => ctx.db.prepare('SELECT used FROM subscriptions WHERE id = ?').get(sub.data.id).used;
  assert.equal(used(), 1);
  await api(`/api/orders/${o1.id}/cancel`, { token: C.token, method: 'POST', body: {} });
  assert.equal(used(), 0);

  // A promo code replaces the plan discount (no quota used).
  const p = (await api('/api/orders/estimate', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: SCHOOL, promoCode: 'HEMAT2RB' } })).data[0];
  assert.equal(p.subscription, null);
  assert.equal(p.promoCode, 'HEMAT2RB');

  // Quota exhausted -> no more discount.
  ctx.db.prepare('UPDATE subscriptions SET used = quota WHERE id = ?').run(sub.data.id);
  const ex = (await api('/api/orders/estimate', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: SCHOOL } })).data[0];
  assert.equal(ex.subscription, null);
  assert.equal(ex.discount, 0);

  // Expiry with auto-renew charges the wallet and starts a fresh period.
  ctx.db.prepare(`UPDATE subscriptions SET ends_at = datetime('now', '-1 minute') WHERE id = ?`).run(sub.data.id);
  const b1 = balance(C.user.id);
  subscriptionTick();
  const mine = (await api('/api/subscriptions', { token: C.token })).data.mine;
  const renewed = mine.find((s) => s.status === 'active' && s.planId === plan.id);
  assert.ok(renewed && renewed.id !== sub.data.id);
  assert.equal(renewed.used, 0);
  assert.equal(balance(C.user.id), b1 - 15000);
  assert.equal(mine.find((s) => s.id === sub.data.id).status, 'expired');

  // Not enough balance -> expires instead of renewing.
  ctx.db.prepare(`UPDATE subscriptions SET ends_at = datetime('now', '-1 minute') WHERE id = ?`).run(renewed.id);
  const keep = balance(C.user.id);
  ctx.db.prepare('UPDATE users SET balance = 100 WHERE id = ?').run(C.user.id);
  subscriptionTick();
  assert.equal(ctx.db.prepare(`SELECT COUNT(*) n FROM subscriptions WHERE user_id = ? AND status = 'active'`).get(C.user.id).n, 0);
  assert.equal(balance(C.user.id), 100);
  ctx.db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(keep, C.user.id);

  // Admin can stop a subscription with a refund.
  const s2 = (await api(`/api/subscriptions/plans/${plan.id}/buy`, { token: C.token, method: 'POST', body: {} })).data;
  const b2 = balance(C.user.id);
  const cancel = await api(`/api/admin/subscriptions/subs/${s2.id}/cancel`, { token: A.token, method: 'POST', body: { refund: 10000 } });
  assert.equal(cancel.data.status, 'cancelled');
  assert.equal(balance(C.user.id), b2 + 10000);
  assert.equal((await api(`/api/admin/subscriptions/subs/${s2.id}/cancel`, { token: A.token, method: 'POST', body: {} })).status, 409);
});

test('antar-jemput rutin: prepaid schedule, dispatch, regular driver, skip & cancel refunds', async () => {
  const start = addDays(localNow().date, 1);
  const body = { service: 'ride', pickup: HOME, destination: SCHOOL, days: [1, 2, 3, 4, 5, 6, 7], goTime: '06:30', returnTime: '13:00', startDate: start, weeks: 1, notes: 'Anak saya, Dimas' };
  const bad1 = await api('/api/subscriptions/commutes/quote', { token: C.token, method: 'POST', body: { ...body, returnTime: '06:00' } });
  assert.equal(bad1.status, 400);
  assert.equal((await api('/api/subscriptions/commutes/quote', { token: C.token, method: 'POST', body: { ...body, weeks: 99 } })).status, 400);
  const q = (await api('/api/subscriptions/commutes/quote', { token: C.token, method: 'POST', body })).data;
  assert.equal(q.tripCount, 14);
  assert.equal(q.total, q.price * 14);
  assert.ok(q.discount > 0 && q.total < q.normalTotal);

  const b0 = balance(C.user.id);
  const cm = await api('/api/subscriptions/commutes', { token: C.token, method: 'POST', body });
  assert.equal(cm.status, 201, JSON.stringify(cm.data));
  assert.equal(balance(C.user.id), b0 - q.total);
  assert.equal(cm.data.tripList.length, 14);
  assert.equal(cm.data.tripList[0].leg, 'go');

  // Skip one trip -> refunded.
  const skipT = cm.data.tripList[3];
  const sk = await api(`/api/subscriptions/commutes/${cm.data.id}/trips/${skipT.id}/skip`, { token: C.token, method: 'POST' });
  assert.equal(sk.data.tripList.find((t) => t.id === skipT.id).status, 'skipped');
  assert.equal(balance(C.user.id), b0 - q.total + q.price);

  // The first trip becomes due: an order is created (no extra charge) and offered to the driver.
  await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: -6.2005, lng: 106.8435 } });
  const first = cm.data.tripList[0];
  ctx.db.prepare('UPDATE commute_trips SET scheduled_at = ? WHERE id = ?').run(Date.now() + 5 * 60000, first.id);
  const b1 = balance(C.user.id);
  const offerP = once(dSock, 'order:offer');
  subscriptionTick();
  const offer = await offerP;
  assert.equal(offer.order.meta.commute.code, cm.data.code);
  assert.equal(offer.order.total, q.price);
  assert.equal(balance(C.user.id), b1, 'already prepaid');
  const oid = offer.order.id;
  await api(`/api/driver/offers/${oid}/accept`, { token: D.token, method: 'POST' });
  const pin = ctx.db.prepare('SELECT pin FROM orders WHERE id = ?').get(oid).pin;
  await api(`/api/driver/orders/${oid}/status`, { token: D.token, method: 'POST', body: { status: 'arrived' } });
  await api(`/api/driver/orders/${oid}/status`, { token: D.token, method: 'POST', body: { status: 'on_trip', pin } });
  const done = await api(`/api/driver/orders/${oid}/status`, { token: D.token, method: 'POST', body: { status: 'completed' } });
  assert.equal(done.data.status, 'completed', JSON.stringify(done.data));

  let detail = (await api(`/api/subscriptions/commutes/${cm.data.id}`, { token: C.token })).data;
  assert.equal(detail.regularDriver.name, 'Budi Santoso');
  assert.equal(detail.tripList.find((t) => t.id === first.id).status, 'completed');
  assert.equal(detail.stats.completed, 1);

  // The next trip goes to the regular driver first, even when another driver is closer.
  const other = ctx.db.prepare('SELECT user_id FROM drivers WHERE user_id != ? AND vehicle_type = ? LIMIT 1').get(D.user.id, 'bike').user_id;
  ctx.db.prepare(`UPDATE drivers SET status = 'online', approved = 1, lat = ?, lng = ? WHERE user_id = ?`).run(SCHOOL.lat, SCHOOL.lng, other);
  const second = cm.data.tripList[1];
  ctx.db.prepare('UPDATE commute_trips SET scheduled_at = ? WHERE id = ?').run(Date.now() + 5 * 60000, second.id);
  const offer2P = once(dSock, 'order:offer');
  subscriptionTick();
  const offer2 = await offer2P;
  assert.equal(offer2.order.meta.commute.leg, 'return');
  assert.equal(offer2.order.pickup.name, 'Sekolah', 'return leg swaps pickup and destination');
  // Customer cancels this one: the trip price comes back through the normal order refund.
  const b2 = balance(C.user.id);
  await api(`/api/orders/${offer2.order.id}/cancel`, { token: C.token, method: 'POST', body: {} });
  assert.equal(balance(C.user.id), b2 + q.price);
  ctx.db.prepare(`UPDATE drivers SET status = 'offline' WHERE user_id = ?`).run(other);

  // A long-missed trip (server was down) is refunded instead of dispatched late.
  const third = cm.data.tripList[2];
  ctx.db.prepare('UPDATE commute_trips SET scheduled_at = ? WHERE id = ?').run(Date.now() - 60 * 60000, third.id);
  const b3 = balance(C.user.id);
  subscriptionTick();
  assert.equal(ctx.db.prepare('SELECT status FROM commute_trips WHERE id = ?').get(third.id).status, 'failed');
  assert.equal(balance(C.user.id), b3 + q.price);

  // Other customers can't see it; admin can; cancelling refunds every remaining trip.
  const other2 = await api(`/api/subscriptions/commutes/${cm.data.id}`, { token: (await login(DEMO.driverCar)).token });
  assert.equal(other2.status, 403);
  assert.equal((await api(`/api/admin/subscriptions/commutes/${cm.data.id}`, { token: A.token })).data.customer.name, 'Rizky');
  detail = (await api(`/api/subscriptions/commutes/${cm.data.id}`, { token: C.token })).data;
  const remaining = detail.tripList.filter((t) => t.status === 'scheduled').length;
  const b4 = balance(C.user.id);
  const cancel = await api(`/api/subscriptions/commutes/${cm.data.id}/cancel`, { token: C.token, method: 'POST' });
  assert.equal(cancel.data.status, 'cancelled');
  assert.equal(cancel.data.refunded, remaining * q.price);
  assert.equal(balance(C.user.id), b4 + remaining * q.price);
  assert.equal((await api(`/api/subscriptions/commutes/${cm.data.id}/cancel`, { token: C.token, method: 'POST' })).status, 409);

  // Disabled by root -> not offered.
  await api('/api/root/settings/subscription', { token: R.token, method: 'PATCH', body: { commuteEnabled: false } });
  assert.equal((await api('/api/subscriptions/commutes/quote', { token: C.token, method: 'POST', body })).status, 400);
  assert.equal((await api('/api/subscriptions', { token: C.token })).data.features.commute, false);
});

test('langganan driver: fee for 0% commission, offer shows full fare, savings, auto-renew', async () => {
  const bad = await api('/api/admin/subscriptions/driver-plans', { token: A.token, method: 'POST', body: { name: 'Mahal', vehicle: 'bike', price: 10000, durationDays: 1, commissionPct: 30 } });
  assert.equal(bad.status, 400, 'must be below the normal commission');
  const plan = (await api('/api/admin/subscriptions/driver-plans', { token: A.token, method: 'POST', body: {
    name: 'Harian Motor', vehicle: 'bike', price: 10000, durationDays: 1, commissionPct: 0 } })).data;
  const carPlan = (await api('/api/admin/subscriptions/driver-plans', { token: A.token, method: 'POST', body: {
    name: 'Harian Mobil', vehicle: 'car', price: 25000, durationDays: 1, commissionPct: 0 } })).data;
  assert.equal((await api('/api/driver/subscription', { token: C.token })).status, 403);

  const st = (await api('/api/driver/subscription', { token: D.token })).data;
  assert.equal(st.normalCommissionPct, 20);
  assert.ok(st.plans.some((p) => p.id === plan.id));
  assert.ok(!st.plans.some((p) => p.id === carPlan.id), 'car plan hidden for bike driver');
  assert.equal((await api(`/api/driver/subscription/plans/${carPlan.id}/buy`, { token: D.token, method: 'POST', body: {} })).status, 400);

  // Not enough balance.
  const keep = balance(D.user.id);
  ctx.db.prepare('UPDATE users SET balance = 500 WHERE id = ?').run(D.user.id);
  assert.equal((await api(`/api/driver/subscription/plans/${plan.id}/buy`, { token: D.token, method: 'POST', body: {} })).status, 400);
  ctx.db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(Math.max(keep, 50000), D.user.id);

  const b0 = balance(D.user.id);
  const bought = await api(`/api/driver/subscription/plans/${plan.id}/buy`, { token: D.token, method: 'POST', body: { autoRenew: true } });
  assert.equal(bought.status, 201, JSON.stringify(bought.data));
  assert.equal(bought.data.active.commissionPct, 0);
  assert.equal(balance(D.user.id), b0 - 10000);
  assert.equal((await api(`/api/driver/subscription/plans/${plan.id}/buy`, { token: D.token, method: 'POST', body: {} })).status, 409);

  // A cash trip: the offer shows the full fare as earning; on completion only the app fee is owed.
  ctx.db.prepare(`UPDATE drivers SET status = 'offline'`).run();
  await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: HOME.lat, lng: HOME.lng } });
  const offerP = once(dSock, 'order:offer');
  const o = (await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: SCHOOL, paymentMethod: 'cash', useSubscription: false } })).data;
  const offer = await offerP;
  assert.equal(offer.order.id, o.id);
  assert.equal(offer.order.driverEarning, o.fare);
  assert.equal(offer.order.subBonus, o.fare - o.driverEarning);
  await api(`/api/driver/offers/${o.id}/accept`, { token: D.token, method: 'POST' });
  const pin = ctx.db.prepare('SELECT pin FROM orders WHERE id = ?').get(o.id).pin;
  await api(`/api/driver/orders/${o.id}/status`, { token: D.token, method: 'POST', body: { status: 'arrived' } });
  await api(`/api/driver/orders/${o.id}/status`, { token: D.token, method: 'POST', body: { status: 'on_trip', pin } });
  const b1 = balance(D.user.id);
  const done = await api(`/api/driver/orders/${o.id}/status`, { token: D.token, method: 'POST', body: { status: 'completed' } });
  assert.equal(done.data.driverEarning, o.fare);
  assert.equal(balance(D.user.id), b1 - (o.total - o.fare), 'only the app fee is deducted');

  let mine = (await api('/api/driver/subscription', { token: D.token })).data.active;
  assert.equal(mine.trips, 1);
  assert.equal(mine.saved, o.fare - o.driverEarning);

  // Auto-renew from the wallet; admin cancel with refund; then commission is normal again.
  ctx.db.prepare(`UPDATE driver_subs SET ends_at = datetime('now', '-1 minute') WHERE id = ?`).run(mine.id);
  const b2 = balance(D.user.id);
  subscriptionTick();
  const renewed = (await api('/api/driver/subscription', { token: D.token })).data.active;
  assert.ok(renewed && renewed.id !== mine.id);
  assert.equal(balance(D.user.id), b2 - 10000);
  const subs = (await api('/api/admin/subscriptions/driver-subs?status=active', { token: A.token })).data;
  assert.ok(subs.some((s) => s.id === renewed.id && s.user.id === D.user.id));
  const c = await api(`/api/admin/subscriptions/driver-subs/${renewed.id}/cancel`, { token: A.token, method: 'POST', body: { refund: 10000 } });
  assert.equal(c.data.status, 'cancelled');
  assert.equal(balance(D.user.id), b2);
  assert.equal((await api('/api/driver/subscription', { token: D.token })).data.active, null);

  // Root can switch the feature off.
  await api('/api/root/settings/subscription', { token: R.token, method: 'PATCH', body: { driverPlansEnabled: false } });
  assert.equal((await api(`/api/driver/subscription/plans/${plan.id}/buy`, { token: D.token, method: 'POST', body: {} })).status, 400);
  await api('/api/root/settings/subscription', { token: R.token, method: 'PATCH', body: { driverPlansEnabled: true } });
  await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: false } });
});
