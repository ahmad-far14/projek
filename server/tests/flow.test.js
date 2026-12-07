import { test, before, after } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { io as ioc } from 'socket.io-client';
import { createServer } from '../src/index.js';
import { ctx } from '../src/ctx.js';
import { DEMO, DEMO_PASSWORD } from '../src/seed.js';

let srv, base;
const sockets = [];

async function api(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}
async function otp(phone, purpose = 'register') {
  const r = await api('/api/auth/otp', { method: 'POST', body: { phone, purpose } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.devCode;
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

// Minimal PNG (signature + padding) used as an uploaded photo.
export const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]).toString('base64');

const HOME = { name: 'Jl. Melati Raya No. 10', address: 'Menteng', lat: -6.2010, lng: 106.8440 };
const RSU = { name: 'RSU Esnawan Antariksa', address: 'Halim', lat: -6.2560, lng: 106.8790 };

let C, D, A; // customer, bike driver, admin sessions
let dSock, cSock;

before(async () => {
  srv = await createServer({ dbFile: ':memory:', offerTimeoutMs: 1500, searchTimeoutMs: 3000, retryMs: 200, simulator: false, jwtSecret: 'test-secret',
    uploadDir: path.join(os.tmpdir(), `projek-test-uploads-${process.pid}`) });
  base = `http://localhost:${await srv.listen(0)}`;
  ctx.db.prepare(`UPDATE drivers SET status = 'offline'`).run(); // only our test driver will be online
  C = await login(DEMO.customer);
  D = await login(DEMO.driverBike);
  A = await login(DEMO.admin);
  cSock = await connect(C.token);
  dSock = await connect(D.token);
});

after(async () => {
  sockets.forEach((s) => s.close());
  await srv.close();
});

test('auth guards', async () => {
  assert.equal((await api('/api/auth/login', { method: 'POST', body: { phone: DEMO.customer, password: 'salah123' } })).status, 400);
  assert.equal((await api('/api/orders')).status, 401);
  assert.equal((await api('/api/admin/stats', { token: C.token })).status, 403);
  // wrong OTP rejected, correct OTP accepted, resend throttled
  const code = await otp('+6285700001111');
  assert.equal((await api('/api/auth/otp', { method: 'POST', body: { phone: '085700001111', purpose: 'register' } })).status, 429);
  assert.equal((await api('/api/auth/register', { method: 'POST', body: { name: 'Tes', phone: '085700001111', password: 'rahasia1', otp: code === '000000' ? '111111' : '000000' } })).status, 400);
  const reg = await api('/api/auth/register', { method: 'POST', body: { name: 'Tes', phone: '+6285700001111', password: 'rahasia1', otp: code } });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.phone, '085700001111');
  assert.equal((await api('/api/auth/register', { method: 'POST', body: { name: 'Tes', phone: '085700001111', password: 'rahasia1', otp: code } })).status, 409);
  assert.equal((await api('/api/auth/otp', { method: 'POST', body: { phone: '085700001111', purpose: 'register' } })).status, 409);
  // forgot password via OTP
  const rc = await otp('085700001111', 'reset');
  assert.equal((await api('/api/auth/reset-password', { method: 'POST', body: { phone: '085700001111', otp: rc, newPassword: 'barubaru1' } })).status, 200);
  assert.equal((await api('/api/auth/reset-password', { method: 'POST', body: { phone: '085700001111', otp: rc, newPassword: 'lagi1234' } })).status, 400);
  assert.equal((await api('/api/auth/login', { method: 'POST', body: { phone: '085700001111', password: 'barubaru1' } })).status, 200);
});

test('estimate returns ride & car options', async () => {
  const r = await api('/api/orders/estimate', { token: C.token, method: 'POST', body: { services: ['ride', 'car'], pickup: HOME, destination: RSU, promoCode: undefined } });
  assert.equal(r.status, 200);
  assert.equal(r.data.length, 2);
  assert.ok(r.data[0].fare >= 10000 && r.data[1].fare >= 25000);
  assert.equal(r.data[0].total, r.data[0].fare + 2000);
});

test('full ride lifecycle: wallet + promo, dispatch, tracking, chat, completion, rating', async () => {
  await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: -6.1995, lng: 106.8425 } });
  const cBefore = balance(C.user.id);
  const dBefore = balance(D.user.id);

  const offerP = once(dSock, 'order:offer');
  const create = await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: RSU, paymentMethod: 'wallet', promoCode: 'hemat2rb' } });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  const order = create.data;
  assert.equal(order.status, 'searching');
  assert.equal(order.discount, 2000);
  assert.equal(order.total, order.fare);
  assert.equal(balance(C.user.id), cBefore - order.total);

  const offer = await offerP;
  assert.equal(offer.order.id, order.id);
  // the boarding PIN is only ever shown to the passenger
  assert.match(order.pin, /^\d{4}$/);
  assert.equal(offer.order.pin, undefined);
  assert.equal(offer.order.customer.phone, null);

  const acceptedP = once(cSock, 'order:update', (o) => o.id === order.id && o.status === 'accepted');
  const acc = await api(`/api/driver/offers/${order.id}/accept`, { token: D.token, method: 'POST' });
  assert.equal(acc.status, 200, JSON.stringify(acc.data));
  const accepted = await acceptedP;
  assert.equal(accepted.driver.name, 'Budi Santoso');
  assert.equal(accepted.driver.plate, 'B 4321 PJK');

  // live location reaches the customer
  const locP = once(cSock, 'driver:location', (l) => l.orderId === order.id);
  dSock.emit('driver:location', { lat: -6.2, lng: 106.843 });
  const loc = await locP;
  assert.equal(loc.lat, -6.2);

  // chat both ways
  const chatP = once(dSock, 'chat:message');
  assert.equal((await api(`/api/orders/${order.id}/messages`, { token: C.token, method: 'POST', body: { body: 'Saya di depan pagar hijau' } })).status, 201);
  assert.equal((await chatP).body, 'Saya di depan pagar hijau');
  assert.equal((await api(`/api/orders/${order.id}/messages`, { token: D.token })).data.length, 1);

  // invalid transition rejected
  assert.equal((await api(`/api/driver/orders/${order.id}/status`, { token: D.token, method: 'POST', body: { status: 'completed' } })).status, 409);
  // driver can't go offline while busy
  assert.equal((await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: false } })).status, 409);

  // starting the trip needs the passenger's PIN
  assert.equal(accepted.pin, order.pin);
  assert.equal((await api(`/api/driver/orders/${order.id}`, { token: D.token })).data.pin, undefined);
  for (const s of ['arrived', 'on_trip', 'completed']) {
    if (s === 'on_trip') {
      assert.equal((await api(`/api/driver/orders/${order.id}/status`, { token: D.token, method: 'POST', body: { status: s } })).status, 400);
      const wrong = order.pin === '0000' ? '1111' : '0000';
      const w = await api(`/api/driver/orders/${order.id}/status`, { token: D.token, method: 'POST', body: { status: s, pin: wrong } });
      assert.equal(w.status, 400);
      assert.match(w.data.error, /Sisa 4/);
    }
    const r = await api(`/api/driver/orders/${order.id}/status`, { token: D.token, method: 'POST', body: { status: s, pin: order.pin } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.status, s);
  }
  assert.equal(balance(D.user.id), dBefore + order.driverEarning);
  assert.equal(order.driverEarning, Math.round(order.fare * 0.8 / 100) * 100);

  // cannot cancel a completed order; rating works once
  assert.equal((await api(`/api/orders/${order.id}/cancel`, { token: C.token, method: 'POST' })).status, 409);
  assert.equal((await api(`/api/orders/${order.id}/rate`, { token: C.token, method: 'POST', body: { rating: 5, review: 'Mantap' } })).status, 200);
  assert.equal((await api(`/api/orders/${order.id}/rate`, { token: C.token, method: 'POST', body: { rating: 4 } })).status, 409);

  const st = await api('/api/driver/state', { token: D.token });
  assert.equal(st.data.activeOrder, null);
  assert.equal(st.data.user.driver.status, 'online');
});

test('reject re-dispatches; customer cancel refunds and frees driver', async () => {
  const before = balance(C.user.id);
  const offer1 = once(dSock, 'order:offer');
  const o = (await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: RSU, paymentMethod: 'wallet' } })).data;
  await offer1;
  // duplicate active order of the same service is blocked
  assert.equal((await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: RSU } })).status, 409);
  const offer2 = once(dSock, 'order:offer', (x) => x.order.id === o.id);
  assert.equal((await api(`/api/driver/offers/${o.id}/reject`, { token: D.token, method: 'POST' })).status, 200);
  await offer2; // only driver nearby -> offered again next round
  await api(`/api/driver/offers/${o.id}/accept`, { token: D.token, method: 'POST' });
  const cancelledP = once(dSock, 'order:cancelled');
  const c = await api(`/api/orders/${o.id}/cancel`, { token: C.token, method: 'POST', body: { reason: 'Salah titik' } });
  assert.equal(c.data.status, 'cancelled');
  await cancelledP;
  assert.equal(balance(C.user.id), before);
  assert.equal((await api('/api/driver/state', { token: D.token })).data.user.driver.status, 'online');
});

test('no driver found -> no_driver and refund', async () => {
  const before = balance(C.user.id);
  const nd = once(cSock, 'order:update', (x) => x.status === 'no_driver', 6000);
  const o = (await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'car', pickup: HOME, destination: RSU, paymentMethod: 'wallet' } })).data;
  assert.equal(balance(C.user.id), before - o.total);
  const done = await nd;
  assert.equal(done.id, o.id);
  assert.equal(balance(C.user.id), before);
});

test('food order paid cash: driver settlement deducts platform share', async () => {
  const m = (await api('/api/merchants?category=food')).data.find((x) => x.name.includes('Geprek'));
  const menu = (await api(`/api/merchants/${m.id}`)).data.products;
  const dBefore = balance(D.user.id);
  const offerP = once(dSock, 'order:offer');
  const r = await api('/api/orders', { token: C.token, method: 'POST', body: {
    service: 'food', merchantId: m.id, items: [{ productId: menu[0].id, qty: 2 }, { productId: menu[3].id, qty: 1 }],
    destination: HOME, paymentMethod: 'cash', promoCode: 'FOOD50' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o = r.data;
  assert.equal(o.itemsTotal, menu[0].price * 2 + menu[3].price);
  assert.ok(o.discount > 0);
  await offerP;
  await api(`/api/driver/offers/${o.id}/accept`, { token: D.token, method: 'POST' });
  for (const s of ['arrived', 'on_trip', 'completed']) await api(`/api/driver/orders/${o.id}/status`, { token: D.token, method: 'POST', body: { status: s } });
  const owed = o.total - o.itemsTotal - o.driverEarning;
  assert.equal(balance(D.user.id), dBefore - owed);
});

test('send package requires recipient details', async () => {
  const bad = await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'send', pickup: HOME, destination: RSU } });
  assert.equal(bad.status, 400);
  const offerP = once(dSock, 'order:offer');
  const ok = await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'send', pickup: HOME, destination: RSU, recipientName: 'Ani', recipientPhone: '081211112222', packageDesc: 'Dokumen', paymentMethod: 'wallet' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.meta.recipientName, 'Ani');
  await offerP;
  await api(`/api/orders/${ok.data.id}/cancel`, { token: C.token, method: 'POST' });
});

test('wallet top up, transfer, insufficient balance', async () => {
  const b0 = (await api('/api/wallet', { token: C.token })).data.balance;
  assert.equal((await api('/api/wallet/topup', { token: C.token, method: 'POST', body: { amount: 50000 } })).data.balance, b0 + 50000);
  const t = await api('/api/wallet/transfer', { token: C.token, method: 'POST', body: { phone: DEMO.driverBike, amount: 10000, note: 'tip' } });
  assert.equal(t.status, 200);
  assert.equal(t.data.balance, b0 + 40000);
  assert.equal((await api('/api/wallet/transfer', { token: C.token, method: 'POST', body: { phone: DEMO.driverBike, amount: 9999999 } })).status, 400);
  const txs = (await api('/api/wallet', { token: C.token })).data.transactions;
  assert.equal(txs[0].type, 'transfer_out');
});

test('digital products: pulsa, tagihan (no double pay), tiket', async () => {
  await api('/api/wallet/topup', { token: C.token, method: 'POST', body: { amount: 1000000 } });
  const b0 = balance(C.user.id);
  const p = await api('/api/digital/pulsa', { token: C.token, method: 'POST', body: { phone: '081298765432', productId: 'P20000' } });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  assert.equal(p.data.meta.operator, 'Telkomsel');
  assert.equal(balance(C.user.id), b0 - 21500);

  const inq = await api('/api/digital/tagihan/inquiry', { token: C.token, method: 'POST', body: { type: 'pln', number: '512345678901' } });
  assert.equal(inq.status, 200);
  assert.equal(inq.data.alreadyPaid, false);
  const pay = await api('/api/digital/tagihan/pay', { token: C.token, method: 'POST', body: { type: 'pln', number: '512345678901' } });
  assert.equal(pay.status, 201, JSON.stringify(pay.data));
  assert.equal(pay.data.total, inq.data.total);
  assert.equal((await api('/api/digital/tagihan/pay', { token: C.token, method: 'POST', body: { type: 'pln', number: '512345678901' } })).status, 400);

  const tk = await api('/api/digital/tiket', { token: C.token, method: 'POST', body: { eventId: 2, qty: 2 } });
  assert.equal(tk.status, 201, JSON.stringify(tk.data));
  assert.equal(tk.data.meta.ticketCodes.length, 2);
});

test('driver registration needs admin approval', async () => {
  const code = await otp('089900001111');
  const r = await api('/api/auth/register-driver', { method: 'POST', body: { name: 'Driver Baru', phone: '089900001111', password: 'rahasia1', vehicleType: 'bike', vehicleName: 'Honda Supra', plate: 'b 1 abc', otp: code } });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.driver.plate, 'B 1 ABC');
  assert.equal((await api('/api/driver/online', { token: r.data.token, method: 'POST', body: { online: true, lat: -6.2, lng: 106.84 } })).status, 403);
  // admin can't approve until KTP, SIM, STNK and selfie are uploaded
  assert.equal((await api(`/api/admin/users/${r.data.user.id}`, { token: A.token, method: 'PATCH', body: { approved: true } })).status, 409);
  assert.equal((await api('/api/driver/documents', { token: r.data.token, method: 'POST', body: { type: 'ktp', image: 'data:image/png;base64,' + Buffer.from('<?php evil').toString('base64') } })).status, 400);
  for (const type of ['ktp', 'sim', 'stnk', 'selfie']) {
    const up = await api('/api/driver/documents', { token: r.data.token, method: 'POST', body: { type, image: PNG } });
    assert.equal(up.status, 201, JSON.stringify(up.data));
  }
  const docs = (await api(`/api/admin/users/${r.data.user.id}/documents`, { token: A.token })).data;
  assert.ok(docs.every((d) => d.uploaded));
  const file = await fetch(base + docs[0].url);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(base + docs[0].url.replace(/sig=[^&]+/, 'sig=AAAA'))).status, 403);
  assert.equal((await fetch(base + '/api/files/..%2F..%2Fprojek.db?exp=9999999999&sig=x')).status, 404);
  assert.equal((await api(`/api/admin/users/${r.data.user.id}`, { token: A.token, method: 'PATCH', body: { approved: true } })).status, 200);
  assert.equal((await api('/api/driver/online', { token: r.data.token, method: 'POST', body: { online: true, lat: -6.2, lng: 106.84 } })).status, 200);
  const stats = (await api('/api/admin/stats', { token: A.token })).data;
  assert.ok(stats.completedToday >= 2);
  assert.equal(typeof stats.revenueToday, 'number');
});

test('admin manages merchants & products; customers see changes', async () => {
  const m = await api('/api/admin/merchants', { token: A.token, method: 'POST', body: { name: 'Sate Pak Kumis', category: 'food', tags: 'sate, malam', address: 'Jl. Sabang 1', lat: -6.19, lng: 106.83, image: '🍢' } });
  assert.equal(m.status, 201, JSON.stringify(m.data));
  assert.equal((await api(`/api/admin/merchants/${m.data.id}`, { token: C.token, method: 'PATCH', body: { isOpen: false } })).status, 403);
  const p = await api(`/api/admin/merchants/${m.data.id}/products`, { token: A.token, method: 'POST', body: { name: 'Sate Ayam 10 tusuk', price: 30000, image: '🍢' } });
  assert.equal(p.status, 201);
  assert.equal((await api(`/api/admin/merchants/${m.data.id}/products`, { token: A.token, method: 'POST', body: { name: 'X', price: -1 } })).status, 400);
  assert.equal((await api(`/api/admin/products/${p.data.id}`, { token: A.token, method: 'PATCH', body: { price: 32000, isAvailable: false } })).data.price, 32000);
  const pub = (await api(`/api/merchants/${m.data.id}`)).data;
  assert.equal(pub.products[0].isAvailable, false);
  const order = await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'food', merchantId: m.data.id, items: [{ productId: p.data.id, qty: 1 }], destination: HOME } });
  assert.equal(order.status, 400); // sold out
  await api(`/api/admin/merchants/${m.data.id}`, { token: A.token, method: 'PATCH', body: { isOpen: false } });
  assert.equal((await api(`/api/merchants/${m.data.id}`)).data.isOpen, false);
});
