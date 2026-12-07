import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { io as ioc } from 'socket.io-client';
import { createServer } from '../src/index.js';
import { ctx } from '../src/ctx.js';
import { safetyTick } from '../src/safety.js';
import { DEMO, DEMO_PASSWORD } from '../src/seed.js';

let srv, base;
const sockets = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(p, { token, method = 'GET', body } = {}) {
  const res = await fetch(base + p, {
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
const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]).toString('base64');

const HOME = { name: 'Jl. Melati Raya No. 10', address: 'Menteng', lat: -6.2010, lng: 106.8440 };
const RSU = { name: 'RSU Esnawan Antariksa', address: 'Halim', lat: -6.2560, lng: 106.8790 };

let C, D, A, cSock, dSock, aSock;

before(async () => {
  srv = await createServer({
    dbFile: ':memory:', offerTimeoutMs: 1500, searchTimeoutMs: 1500, retryMs: 200, simulator: false, jwtSecret: 'test-secret',
    uploadDir: path.join(os.tmpdir(), `projek-test-uploads-${process.pid}`),
    safety: { trailIntervalMs: 0, crashCheckTimeoutMs: 800, checkTimeoutMs: 800, signalLostMs: 400, tickMs: 600000, stopMs: 600000, cooldownMs: 0 },
  });
  base = `http://localhost:${await srv.listen(0)}`;
  ctx.db.prepare(`UPDATE drivers SET status = 'offline'`).run();
  C = await login(DEMO.customer);
  D = await login(DEMO.driverBike);
  A = await login(DEMO.admin);
  cSock = await connect(C.token);
  dSock = await connect(D.token);
  aSock = await connect(A.token);
});

after(async () => {
  sockets.forEach((s) => s.close());
  await srv.close();
});

const loc = (lat, lng) => api('/api/driver/location', { token: D.token, method: 'POST', body: { lat, lng } });
const status = (id, s, pin) => api(`/api/driver/orders/${id}/status`, { token: D.token, method: 'POST', body: { status: s, pin } });

async function rideOnTrip() {
  const on = await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: -6.1995, lng: 106.8425 } });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  const offerP = once(dSock, 'order:offer');
  const order = (await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: RSU, paymentMethod: 'wallet' } })).data;
  await offerP;
  assert.equal((await api(`/api/driver/offers/${order.id}/accept`, { token: D.token, method: 'POST' })).status, 200);
  assert.equal((await status(order.id, 'arrived')).status, 200);
  assert.equal((await status(order.id, 'on_trip', order.pin)).status, 200);
  return order;
}

test('emergency contact, trip sharing, crash check-in escalation, SOS, accident freeze and admin console', async () => {
  // emergency contact
  assert.equal((await api('/api/auth/me', { token: C.token, method: 'PATCH', body: { name: C.user.name, emergencyPhone: DEMO.customer, emergencyName: 'Saya' } })).status, 400);
  const me = await api('/api/auth/me', { token: C.token, method: 'PATCH', body: { name: C.user.name, emergencyPhone: '+6281299998888', emergencyName: 'Ibu' } });
  assert.equal(me.status, 200);
  assert.deepEqual(me.data.user.emergencyContact, { name: 'Ibu', phone: '081299998888' });

  const before = balance(C.user.id);
  const order = await rideOnTrip();

  // public live-trip link
  assert.equal((await api('/api/track/notatoken')).status, 404);
  const tr = await api(`/api/track/${order.shareToken}`);
  assert.equal(tr.status, 200);
  assert.equal(tr.data.live, true);
  assert.equal(tr.data.driver.plate, 'B 4321 PJK');
  assert.equal(tr.data.passenger, C.user.name.split(' ')[0]);

  // moving ~60 km/h then a dead stop => crash check-in to both
  const cCheckP = once(cSock, 'safety:check', (c) => c.kind === 'crash');
  const dCheckP = once(dSock, 'safety:check', (c) => c.kind === 'crash');
  await loc(-6.2100, 106.8500); await sleep(600);
  await loc(-6.2100, 106.8500); await sleep(600);
  await loc(-6.2101, 106.8500); await sleep(600);
  await loc(-6.2101, 106.8500);
  const check = await cCheckP;
  await dCheckP;
  assert.equal((await api('/api/safety/checks', { token: D.token })).data.length, 1);

  // passenger says safe, driver never answers => escalated to admins as an automatic incident
  const autoP = once(aSock, 'incident:new', (i) => i.type === 'auto_crash', 3000);
  assert.equal((await api(`/api/safety/checks/${check.id}`, { token: C.token, method: 'POST', body: { answer: 'safe' } })).status, 200);
  const auto = await autoP;
  assert.equal(auto.urgent, true);
  assert.equal(auto.source, 'auto');
  assert.match(auto.description, /Budi Santoso/);
  assert.equal((await api('/api/safety/checks', { token: D.token })).data.length, 0);

  // SOS: alerts admins, deduplicated on repeated presses, emergency contact notified
  const sosP = once(aSock, 'incident:new', (i) => i.type === 'sos');
  const sos = await api('/api/safety/sos', { token: C.token, method: 'POST', body: { lat: -6.2101, lng: 106.85 } });
  assert.equal(sos.status, 201);
  assert.equal(sos.data.orderId, order.id);
  await sosP;
  assert.equal((await api('/api/safety/sos', { token: C.token, method: 'POST', body: {} })).data.id, sos.data.id);

  // accident reported by driver: trip frozen, passenger refunded, driver held off dispatch
  const alertP = once(cSock, 'safety:alert');
  const acc = await api('/api/safety/sos', { token: D.token, method: 'POST', body: { kind: 'accident', description: 'Ditabrak mobil dari kiri' } });
  assert.equal(acc.status, 201);
  await alertP;
  assert.equal((await api(`/api/orders/${order.id}`, { token: C.token })).data.status, 'incident');
  assert.equal(balance(C.user.id), before);
  const st = (await api('/api/driver/state', { token: D.token })).data;
  assert.equal(st.openIncident.id, acc.data.id);
  assert.equal(st.user.driver.status, 'offline');
  assert.equal((await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: -6.2, lng: 106.84 } })).status, 403);
  // still listed as active for the passenger, who can add evidence
  assert.ok((await api('/api/orders?scope=active', { token: C.token })).data.some((o) => o.id === order.id));
  const photo = await api(`/api/safety/incidents/${acc.data.id}/photos`, { token: C.token, method: 'POST', body: { image: PNG } });
  assert.equal(photo.status, 201, JSON.stringify(photo.data));
  assert.equal(photo.data.photos.length, 1);
  assert.equal((await api(`/api/safety/incidents/${acc.data.id}`, { token: C.token, method: 'PATCH', body: { policeReportNo: 'LP/123/XII/2026', hospital: 'RS Premier' } })).data.policeReportNo, 'LP/123/XII/2026');
  // the driver can't read the passenger's private SOS
  assert.equal((await api(`/api/safety/incidents/${sos.data.id}`, { token: D.token })).status, 404);

  // admin console
  const list = (await api('/api/admin/incidents?status=open', { token: A.token })).data;
  assert.ok(list.length >= 3);
  const det = (await api(`/api/admin/incidents/${acc.data.id}`, { token: A.token })).data;
  assert.ok(det.trail.length >= 4);
  assert.equal(det.customer.emergencyContact.phone, '081299998888');
  assert.ok(det.notes.some((n) => /dibekukan/.test(n.body)));
  assert.ok(det.notes.some((n) => /Kontak darurat/.test(n.body)));
  const dBal = balance(D.user.id);
  assert.equal((await api(`/api/admin/incidents/${acc.data.id}/compensate`, { token: A.token, method: 'POST', body: { userId: C.user.id + 9999, amount: 50000 } })).status, 400);
  assert.equal((await api(`/api/admin/incidents/${acc.data.id}/compensate`, { token: A.token, method: 'POST', body: { userId: D.user.id, amount: 250000, note: 'Biaya bengkel' } })).status, 200);
  assert.equal(balance(D.user.id), dBal + 250000);
  // driver stays held until every incident on the frozen trip is closed
  assert.equal((await api(`/api/admin/incidents/${acc.data.id}`, { token: A.token, method: 'PATCH', body: { status: 'resolved' } })).status, 200);
  assert.equal((await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: -6.2, lng: 106.84 } })).status, 403);
  for (const i of list) await api(`/api/admin/incidents/${i.id}`, { token: A.token, method: 'PATCH', body: { status: 'resolved' } });
  assert.equal((await api('/api/driver/online', { token: D.token, method: 'POST', body: { online: true, lat: -6.2, lng: 106.84 } })).status, 200);
  assert.ok(!(await api('/api/orders?scope=active', { token: C.token })).data.some((o) => o.id === order.id));
});

test('route deviation & lost signal check-ins, two-way rating, post-trip report with block', async () => {
  const order = await rideOnTrip();
  // pretend the planned route is a straight road pickup -> destination
  ctx.db.prepare('UPDATE orders SET meta = ? WHERE id = ?').run(JSON.stringify({ route: [[HOME.lat, HOME.lng], [RSU.lat, RSU.lng]] }), order.id);

  const devP = once(cSock, 'safety:check', (c) => c.kind === 'deviation');
  await loc(-6.2200, 106.8400); // ~3 km west of the line
  const dev = await devP;
  const helpP = once(aSock, 'incident:new', (i) => i.type === 'sos');
  const ans = await api(`/api/safety/checks/${dev.id}`, { token: C.token, method: 'POST', body: { answer: 'help' } });
  assert.equal(ans.data.incident.type, 'sos');
  await helpP;

  await sleep(500); // no GPS for longer than signalLostMs
  const sigP = once(cSock, 'safety:check', (c) => c.kind === 'signal');
  safetyTick();
  const sig = await sigP;
  await api(`/api/safety/checks/${sig.id}`, { token: C.token, method: 'POST', body: { answer: 'safe' } });

  assert.equal((await status(order.id, 'completed')).status, 200);
  // driver rates passenger once; rating shows on later offers
  assert.equal((await api(`/api/driver/orders/${order.id}/rate-customer`, { token: D.token, method: 'POST', body: { rating: 4, review: 'Ramah' } })).status, 200);
  assert.equal((await api(`/api/driver/orders/${order.id}/rate-customer`, { token: D.token, method: 'POST', body: { rating: 1 } })).status, 409);
  assert.equal((await api(`/api/driver/orders/${order.id}`, { token: D.token })).data.customer.rating, 4);
  // trip over: share link stops disclosing positions; phones hidden in history
  const tr = (await api(`/api/track/${order.shareToken}`)).data;
  assert.equal(tr.live, false);
  assert.equal(tr.driver, undefined);
  assert.equal((await api(`/api/orders/${order.id}`, { token: C.token })).data.driver.phone, null);

  // passenger reports reckless driving and asks never to be matched again
  const rep = await api('/api/safety/incidents', { token: C.token, method: 'POST', body: { orderId: order.id, type: 'reckless', description: 'Menerobos lampu merah dua kali', blockOther: true } });
  assert.equal(rep.status, 201);
  assert.equal((await api('/api/safety/incidents', { token: C.token, method: 'POST', body: { orderId: order.id, type: 'reckless', description: 'Menerobos lagi' } })).status, 409);
  assert.equal((await api('/api/safety/incidents', { token: C.token, method: 'POST', body: { orderId: order.id, type: 'passenger_problem', description: 'xxxxxxx' } })).status, 400);
  assert.ok((await api('/api/safety/incidents', { token: C.token })).data.some((i) => i.id === rep.data.id));

  // blocked pair: the driver is never offered this passenger again
  let offered = false;
  const h = () => { offered = true; };
  dSock.on('order:offer', h);
  const endP = once(cSock, 'order:update', (o) => o.status === 'no_driver', 5000);
  await api('/api/orders', { token: C.token, method: 'POST', body: { service: 'ride', pickup: HOME, destination: RSU, paymentMethod: 'wallet' } });
  await endP;
  dSock.off('order:offer', h);
  assert.equal(offered, false);
  ctx.db.prepare('DELETE FROM user_blocks').run();
});

test('driver can stop a trip with a problem passenger: refund, incident, block', async () => {
  const before = balance(C.user.id);
  const order = await rideOnTrip();
  assert.equal((await api(`/api/driver/orders/${order.id}/stop`, { token: D.token, method: 'POST', body: { reason: 'x' } })).status, 400);
  const r = await api(`/api/driver/orders/${order.id}/stop`, { token: D.token, method: 'POST', body: { reason: 'Penumpang mabuk dan mengancam', blockOther: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'stopped');
  assert.equal(balance(C.user.id), before);
  assert.equal((await api('/api/driver/state', { token: D.token })).data.user.driver.status, 'online');
  const inc = (await api('/api/admin/incidents?status=open', { token: A.token })).data.find((i) => i.orderId === order.id);
  assert.equal(inc.type, 'passenger_problem');
  assert.equal(inc.reporter.role, 'driver');
  assert.ok(ctx.db.prepare('SELECT 1 FROM user_blocks WHERE a_id = ? AND b_id = ?').get(D.user.id, C.user.id));
});
