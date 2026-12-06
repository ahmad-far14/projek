import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from '../src/index.js';
import { ctx } from '../src/ctx.js';
import { DEMO, DEMO_PASSWORD } from '../src/seed.js';

const KEY = 'SB-Mid-server-TEST';
let srv, base, token, userId;
const realFetch = globalThis.fetch;
const snapCalls = [];

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const res = await realFetch(base + path, { method, headers: { 'content-type': 'application/json', ...(auth && token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
}
const sign = (n) => crypto.createHash('sha512').update(`${n.order_id}${n.status_code}${n.gross_amount}${KEY}`).digest('hex');
const balance = () => ctx.db.prepare('SELECT balance FROM users WHERE id = ?').get(userId).balance;

before(async () => {
  // Stub only the Midtrans Snap API; everything else goes to the real fetch.
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://osrm.test/route/v1/driving/')) {
      return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 12345, duration: 1500, geometry: { coordinates: [[106.844, -6.201], [106.86, -6.23], [106.879, -6.256]] } }] }));
    }
    if (String(url).startsWith('https://osrm.down/')) throw new Error('ECONNREFUSED');
    if (String(url).startsWith('https://app.sandbox.midtrans.com/snap/v1/transactions')) {
      snapCalls.push({ url, opts, body: JSON.parse(opts.body) });
      return new Response(JSON.stringify({ token: 'tok', redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/tok' }), { status: 201 });
    }
    return realFetch(url, opts);
  };
  srv = await createServer({ dbFile: ':memory:', simulator: false, jwtSecret: 'x', midtransServerKey: KEY });
  base = `http://localhost:${await srv.listen(0)}`;
  const r = await api('/api/auth/login', { method: 'POST', body: { phone: DEMO.customer, password: DEMO_PASSWORD } });
  token = r.data.token; userId = r.data.user.id;
});
after(async () => { globalThis.fetch = realFetch; await srv.close(); });

test('midtrans top up: pending -> webhook credits exactly once', async () => {
  const b0 = balance();
  const r = await api('/api/wallet/topup', { method: 'POST', body: { amount: 75000 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.pending, true);
  assert.match(r.data.topup.redirectUrl, /midtrans/);
  assert.equal(snapCalls[0].body.transaction_details.gross_amount, 75000);
  assert.equal(snapCalls[0].opts.headers.Authorization, 'Basic ' + Buffer.from(`${KEY}:`).toString('base64'));
  assert.equal(balance(), b0); // not credited yet

  const id = r.data.topup.id;
  const n = { order_id: id, status_code: '200', gross_amount: '75000.00', transaction_status: 'settlement', payment_type: 'bank_transfer' };
  assert.equal((await api('/api/payments/midtrans/notification', { method: 'POST', auth: false, body: { ...n, signature_key: 'forged' } })).status, 403);
  assert.equal(balance(), b0);

  const ok = await api('/api/payments/midtrans/notification', { method: 'POST', auth: false, body: { ...n, signature_key: sign(n) } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.status, 'paid');
  assert.equal(balance(), b0 + 75000);
  // duplicate notification is ignored
  await api('/api/payments/midtrans/notification', { method: 'POST', auth: false, body: { ...n, signature_key: sign(n) } });
  assert.equal(balance(), b0 + 75000);
});

test('midtrans: expired payment marks topup failed, amount mismatch rejected', async () => {
  const b0 = balance();
  const r = await api('/api/wallet/topup', { method: 'POST', body: { amount: 20000 } });
  const id = r.data.topup.id;
  const wrong = { order_id: id, status_code: '200', gross_amount: '999999.00', transaction_status: 'settlement' };
  assert.equal((await api('/api/payments/midtrans/notification', { method: 'POST', auth: false, body: { ...wrong, signature_key: sign(wrong) } })).status, 400);
  const exp = { order_id: id, status_code: '407', gross_amount: '20000.00', transaction_status: 'expire' };
  const e = await api('/api/payments/midtrans/notification', { method: 'POST', auth: false, body: { ...exp, signature_key: sign(exp) } });
  assert.equal(e.data.status, 'failed');
  assert.equal(balance(), b0);
});

test('routing: OSRM distance/geometry used for pricing; falls back when router is down', async () => {
  const body = { services: ['ride', 'car'], pickup: { name: 'A', lat: -6.201, lng: 106.844 }, destination: { name: 'B', lat: -6.256, lng: 106.879 } };
  ctx.config.routingUrl = 'https://osrm.test';
  const r = await api('/api/orders/estimate', { method: 'POST', body });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data[0].distanceKm, 12.3);
  assert.equal(r.data[0].route.length, 3);
  assert.equal(r.data[1].etaMin, 25 + 3); // car: OSRM minutes + pickup buffer
  assert.equal(r.data[0].fare, Math.ceil((5000 + 2500 * 12.3) / 500) * 500);
  const o = await api('/api/orders', { method: 'POST', body: { ...body, service: 'ride', paymentMethod: 'cash' } });
  assert.equal(o.status, 201);
  assert.equal(o.data.meta.route.length, 3);
  await api(`/api/orders/${o.data.id}/cancel`, { method: 'POST' });

  ctx.config.routingUrl = 'https://osrm.down';
  const f = await api('/api/orders/estimate', { method: 'POST', body });
  assert.equal(f.status, 200);
  assert.equal(f.data[0].route, null);
  assert.ok(f.data[0].distanceKm > 5);
  ctx.config.routingUrl = '';
});

test('production safety: simulated top up & digital products blocked when simulation not allowed', async () => {
  const key = ctx.config.midtransServerKey;
  ctx.config.midtransServerKey = '';
  ctx.config.allowSimulation = false;
  assert.equal((await api('/api/wallet/topup', { method: 'POST', body: { amount: 50000 } })).status, 503);
  assert.equal((await api('/api/digital/tiket', { method: 'POST', body: { eventId: 1, qty: 1 } })).status, 503);
  ctx.config.allowSimulation = true;
  assert.equal((await api('/api/wallet/topup', { method: 'POST', body: { amount: 50000 } })).status, 200);
  ctx.config.midtransServerKey = key;
});
