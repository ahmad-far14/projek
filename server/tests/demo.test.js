import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/index.js';

let srv;
after(() => srv?.close());

async function api(base, path, body) {
  const res = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  return { status: res.status, data: await res.json() };
}

test('login demo: tombol "Coba sebagai" & data demo', async () => {
  srv = await createServer({ dbFile: ':memory:', simulator: false, jwtSecret: 'test-secret', subTickMs: 3600000, demoLogin: true });
  const base = `http://localhost:${await srv.listen(0)}`;
  const { data } = await api(base, '/api/auth/demo');
  assert.deepEqual(data.accounts.map((a) => a.key), ['customer', 'driverBike', 'driverCar', 'admin', 'root']);

  const d = await api(base, '/api/auth/demo-login', { as: 'driverBike' });
  assert.equal(d.status, 200);
  assert.equal(d.data.user.role, 'driver');
  const root = await api(base, '/api/auth/demo-login', { as: 'root' });
  assert.equal(root.data.user.isRoot, true);
  assert.equal((await api(base, '/api/auth/demo-login', { as: 'x' })).status, 400);

  // Seeded history & plans for the demo customer.
  const c = await api(base, '/api/auth/demo-login', { as: 'customer' });
  const orders = await (await fetch(base + '/api/orders', { headers: { authorization: `Bearer ${c.data.token}` } })).json();
  assert.ok(orders.length >= 5);
  assert.ok(orders.some((o) => o.status === 'completed' && o.rating === 5));

  // Turned off => endpoints disappear.
  const { ctx } = await import('../src/ctx.js');
  ctx.config.demoLogin = false;
  assert.equal((await api(base, '/api/auth/demo')).status, 404);
  assert.equal((await api(base, '/api/auth/demo-login', { as: 'admin' })).status, 404);
});
