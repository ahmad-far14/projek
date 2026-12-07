import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { io as ioc } from 'socket.io-client';
import { createServer } from '../src/index.js';
import { ctx } from '../src/ctx.js';
import { DEMO, DEMO_PASSWORD } from '../src/seed.js';

let srv, base, A, C, D, dSock, pushSrv, pushUrl;
const sockets = [];
const received = []; // { headers, body }

async function api(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}
const login = async (phone) => (await api('/api/auth/login', { method: 'POST', body: { phone, password: DEMO_PASSWORD } })).data;
const balance = (id) => ctx.db.prepare('SELECT balance FROM users WHERE id = ?').get(id).balance;
const once = (s, ev, ms = 5000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout ${ev}`)), ms);
  s.once(ev, (d) => { clearTimeout(t); res(d); });
});
const waitFor = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); }
  throw new Error('timeout');
};

before(async () => {
  srv = await createServer({ dbFile: ':memory:', offerTimeoutMs: 3000, searchTimeoutMs: 6000, retryMs: 200, simulator: false,
    jwtSecret: 'test-secret', subTickMs: 3600000, pushAnyEndpoint: true });
  base = `http://localhost:${await srv.listen(0)}`;
  ctx.db.prepare(`UPDATE drivers SET status = 'offline'`).run();
  A = await login(DEMO.admin);
  C = await login(DEMO.customer);
  D = await login(DEMO.driverBike);
  const s = ioc(base, { auth: { token: D.token }, transports: ['websocket'] });
  sockets.push(s);
  dSock = await new Promise((res, rej) => { s.on('connect', () => res(s)); s.on('connect_error', rej); });
  // A fake browser push service.
  pushSrv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(req.url.includes('gone') ? 410 : 201).end();
    });
  });
  await new Promise((r) => pushSrv.listen(0, r));
  pushUrl = `http://localhost:${pushSrv.address().port}`;
});

after(async () => {
  for (const s of sockets) s.close();
  pushSrv.close();
  await srv.close();
});

test('tarik saldo: account needs password, hold, admin pays or rejects, cooldown after change', async () => {
  const st = (await api('/api/payout', { token: D.token })).data;
  assert.equal(st.account, null);
  assert.equal(st.minAmount, 20000);
  assert.equal((await api('/api/payout', { token: C.token })).status, 403, 'drivers only');
  assert.equal((await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 20000 } })).status, 400, 'no account yet');

  const acc = { kind: 'bank', provider: 'BCA', accountNo: '1234567890', holderName: 'Budi Santoso' };
  assert.equal((await api('/api/payout/account', { token: D.token, method: 'PUT', body: { ...acc, password: 'salah-sekali' } })).status, 403);
  assert.equal((await api('/api/payout/account', { token: D.token, method: 'PUT', body: { ...acc, accountNo: '12ab', password: DEMO_PASSWORD } })).status, 400);
  assert.equal((await api('/api/payout/account', { token: D.token, method: 'PUT', body: { ...acc, provider: 'XYZ', password: DEMO_PASSWORD } })).status, 400);
  const saved = await api('/api/payout/account', { token: D.token, method: 'PUT', body: { ...acc, password: DEMO_PASSWORD } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.account.accountNo, '•••• 7890', 'masked for the driver too');

  ctx.db.prepare('UPDATE users SET balance = 100000 WHERE id = ?').run(D.user.id);
  await api('/api/root/settings/fees', { token: (await login(DEMO.root)).token, method: 'PATCH', body: { withdrawFee: 2500 } });
  assert.equal((await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 5000 } })).status, 400, 'below minimum');
  assert.equal((await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 99000 } })).status, 400, 'amount + fee > balance');

  const wd = await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 50000 } });
  assert.equal(wd.status, 201, JSON.stringify(wd.data));
  assert.equal(wd.data.status, 'pending');
  assert.equal(balance(D.user.id), 100000 - 52500);
  assert.equal((await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 20000 } })).status, 409, 'one at a time');

  // Admin sees the full account number and pays.
  const list = (await api('/api/admin/withdrawals?status=pending', { token: A.token })).data;
  assert.equal(list.summary.pendingCount, 1);
  assert.equal(list.items[0].accountNo, '1234567890');
  assert.equal((await api(`/api/admin/withdrawals/${wd.data.id}/paid`, { token: D.token, method: 'POST', body: {} })).status, 403);
  const upd = once(dSock, 'withdrawal:update');
  const paid = await api(`/api/admin/withdrawals/${wd.data.id}/paid`, { token: A.token, method: 'POST', body: { ref: 'TRF-001' } });
  assert.equal(paid.data.status, 'paid');
  assert.equal((await upd).status, 'paid');
  assert.equal(balance(D.user.id), 47500, 'no change when paid');
  assert.equal((await api(`/api/admin/withdrawals/${wd.data.id}/reject`, { token: A.token, method: 'POST', body: { reason: 'dobel' } })).status, 409);

  // Rejection returns amount + fee.
  const wd2 = (await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 20000 } })).data;
  assert.equal(balance(D.user.id), 47500 - 22500);
  assert.equal((await api(`/api/admin/withdrawals/${wd2.id}/reject`, { token: A.token, method: 'POST', body: {} })).status, 400, 'reason required');
  const rej = await api(`/api/admin/withdrawals/${wd2.id}/reject`, { token: A.token, method: 'POST', body: { reason: 'Nama rekening tidak cocok' } });
  assert.equal(rej.data.status, 'rejected');
  assert.equal(balance(D.user.id), 47500);
  const hist = (await api('/api/payout', { token: D.token })).data.history;
  assert.deepEqual(hist.map((h) => h.status), ['rejected', 'paid']);

  // Changing the account locks withdrawals for a while.
  await api('/api/payout/account', { token: D.token, method: 'PUT', body: { kind: 'ewallet', provider: 'DANA', accountNo: '081311112222', holderName: 'Budi Santoso', password: DEMO_PASSWORD } });
  const locked = await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 20000 } });
  assert.equal(locked.status, 409);
  assert.match(locked.data.error || locked.data.message, /menit/);
  ctx.db.prepare(`UPDATE payout_accounts SET locked_until = datetime('now', '-1 minute') WHERE user_id = ?`).run(D.user.id);
  const wd3 = await api('/api/payout/withdraw', { token: D.token, method: 'POST', body: { amount: 20000 } });
  assert.equal(wd3.status, 201);
  assert.equal(wd3.data.provider, 'DANA');
  await api(`/api/admin/withdrawals/${wd3.data.id}/reject`, { token: A.token, method: 'POST', body: { reason: 'uji' } });
  await api('/api/root/settings/fees', { token: (await login(DEMO.root)).token, method: 'PATCH', body: { withdrawFee: 0 } });
});

// Decrypt like a browser would (RFC 8291) to prove the payload is readable by the subscriber only.
function decrypt(body, ua, authSecret) {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const shared = ua.computeSecret(asPublic);
  const hkdf = (ikm, s, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, len));
  const ikm = hkdf(shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'last-record delimiter');
  return JSON.parse(plain.subarray(0, -1).toString());
}

function verifyVapid(header, endpoint, publicKey) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.ok(m, header);
  assert.equal(m[2], publicKey);
  const [h, p, sig] = m[1].split('.');
  const pub = Buffer.from(publicKey, 'base64url');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.aud, new URL(endpoint).origin);
  assert.ok(claims.exp > Date.now() / 1000);
}

test('web push: subscribe, encrypted offer & trip notifications, VAPID, gone endpoints removed', async () => {
  const { publicKey } = (await api('/api/push/key')).data;
  assert.equal(Buffer.from(publicKey, 'base64url').length, 65);

  const mk = (who) => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { ecdh: e, auth: crypto.randomBytes(16), endpoint: `${pushUrl}/${who}` }; };
  const dev = mk('driver');
  const cust = mk('customer');
  const sub = (k) => ({ endpoint: k.endpoint, keys: { p256dh: k.ecdh.getPublicKey().toString('base64url'), auth: k.auth.toString('base64url') } });
  assert.equal((await api('/api/push/subscribe', { method: 'POST', body: sub(dev) })).status, 401);
  assert.equal((await api('/api/push/subscribe', { token: D.token, method: 'POST', body: { ...sub(dev), keys: { p256dh: 'abc', auth: 'x' } } })).status, 400);
  assert.equal((await api('/api/push/subscribe', { token: D.token, method: 'POST', body: sub(dev) })).data.devices, 1);
  assert.equal((await api('/api/push/subscribe', { token: C.token, method: 'POST', body: sub(cust) })).data.devices, 1);

  // Production allow-list: arbitrary URLs are refused.
  ctx.config.pushAnyEndpoint = false;
  assert.equal((await api('/api/push/subscribe', { token: D.token, method: 'POST', body: { ...sub(dev), endpoint: 'https://evil.example.com/x' } })).status, 400);
  assert.equal((await api('/api/push/subscribe', { token: D.token, method: 'POST', body: { ...sub(dev), endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } })).status, 201);
  ctx.db.prepare(`DELETE FROM push_subscriptions WHERE endpoint LIKE 'https://fcm%'`).run();
  ctx.config.pushAnyEndpoint = true;

  // An order offer reaches the driver's phone.
  received.length = 0;
  await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: -6.2005, lng: 106.8435 } });
  const o = (await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', paymentMethod: 'cash',
    pickup: { name: 'Rumah', address: 'Menteng', lat: -6.2010, lng: 106.8440 }, destination: { name: 'Kantor', address: 'Cikini', lat: -6.1900, lng: 106.8390 } } })).data;
  const offerPush = await waitFor(() => received.find((r) => r.path === '/driver'));
  assert.equal(offerPush.headers['content-encoding'], 'aes128gcm');
  assert.equal(offerPush.headers.urgency, 'high');
  verifyVapid(offerPush.headers.authorization, dev.endpoint, publicKey);
  const msg = decrypt(offerPush.body, dev.ecdh, dev.auth);
  assert.match(msg.title, /Order baru/);
  assert.equal(msg.url, '/driver');

  // Accept -> customer is told the driver is coming (once per status).
  await api(`/api/driver/offers/${o.id}/accept`, { token: D.token, method: 'POST' });
  const accPush = await waitFor(() => received.find((r) => r.path === '/customer'));
  assert.equal(decrypt(accPush.body, cust.ecdh, cust.auth).title, 'Driver ditemukan');
  await api(`/api/driver/orders/${o.id}/status`, { token: D.token, method: 'POST', body: { status: 'arrived' } });
  await waitFor(() => received.filter((r) => r.path === '/customer').length === 2);
  assert.equal(decrypt(received.filter((r) => r.path === '/customer')[1].body, cust.ecdh, cust.auth).title, 'Driver sudah sampai');

  // Chat goes to the other party only.
  const before = received.length;
  await api(`/api/orders/${o.id}/messages`, { token: D.token, method: 'POST', body: { body: 'Saya di depan gerbang' } });
  const chat = await waitFor(() => received.slice(before).find((r) => r.path === '/customer'));
  assert.equal(decrypt(chat.body, cust.ecdh, cust.auth).body, 'Saya di depan gerbang');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!received.slice(before).some((r) => r.path === '/driver'), 'sender gets no push');
  await api(`/api/orders/${o.id}/cancel`, { token: C.token, method: 'POST', body: {} });

  // A gone subscription is deleted.
  const gone = mk('gone');
  await api('/api/push/subscribe', { token: C.token, method: 'POST', body: sub(gone) });
  assert.equal((await api('/api/push/test', { token: C.token, method: 'POST' })).data.sent, 1);
  assert.equal((await api('/api/push/status', { token: C.token })).data.devices, 1);
  await api('/api/push/unsubscribe', { token: C.token, method: 'POST', body: { endpoint: cust.endpoint } });
  assert.equal((await api('/api/push/status', { token: C.token })).data.devices, 0);
  await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: false } });
});
