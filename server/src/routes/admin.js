import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireAuth, publicDriver } from '../auth.js';
import { bad, conflict, int, notFound, oneOf, str } from '../errors.js';
import { serializeOrder, getOrderRow, cancelByCustomer } from '../orders.js';
import { SERVICES } from '../pricing.js';
import { emitToUser } from '../realtime.js';

const r = Router();
r.use(requireAuth('admin'));

r.get('/stats', (_req, res) => {
  const db = ctx.db;
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const today = `date(created_at) = date('now')`;
  res.json({
    users: one(`SELECT COUNT(*) n FROM users WHERE role = 'customer'`).n,
    drivers: one(`SELECT COUNT(*) n FROM drivers`).n,
    driversOnline: one(`SELECT COUNT(*) n FROM drivers WHERE status != 'offline'`).n,
    driversPending: one(`SELECT COUNT(*) n FROM drivers WHERE approved = 0`).n,
    ordersToday: one(`SELECT COUNT(*) n FROM orders WHERE ${today}`).n,
    ordersActive: one(`SELECT COUNT(*) n FROM orders WHERE status IN ('searching','accepted','arrived','on_trip')`).n,
    completedToday: one(`SELECT COUNT(*) n FROM orders WHERE status = 'completed' AND ${today}`).n,
    gmvToday: one(`SELECT COALESCE(SUM(total),0) n FROM orders WHERE status = 'completed' AND ${today}`).n,
    revenueToday: one(`SELECT COALESCE(SUM(CASE WHEN driver_id IS NULL THEN 0 ELSE total - items_total - driver_earning END),0) n
      FROM orders WHERE status = 'completed' AND ${today}`).n,
    byService: db.prepare(`SELECT service, COUNT(*) n, COALESCE(SUM(total),0) gmv FROM orders WHERE status = 'completed' GROUP BY service`).all()
      .map((x) => ({ ...x, name: SERVICES[x.service]?.name })),
  });
});

r.get('/orders', (req, res) => {
  const params = [];
  let sql = 'SELECT * FROM orders WHERE 1=1';
  if (req.query.status) { sql += ' AND status = ?'; params.push(String(req.query.status)); }
  if (req.query.service) { sql += ' AND service = ?'; params.push(String(req.query.service)); }
  res.json(ctx.db.prepare(sql + ' ORDER BY id DESC LIMIT 200').all(...params).map(serializeOrder));
});

r.post('/orders/:id/cancel', (req, res) => {
  const o = getOrderRow(int(req.params.id, 'id', { min: 1 }));
  if (!o) throw notFound();
  const customer = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(o.customer_id);
  const out = cancelByCustomer(o.id, customer, 'Dibatalkan oleh admin');
  emitToUser(o.customer_id, 'toast', { message: `Pesanan ${o.code} dibatalkan oleh admin` });
  res.json(out);
});

r.get('/users', (req, res) => {
  const role = req.query.role ? oneOf(req.query.role, 'Role', ['customer', 'driver', 'admin']) : null;
  const q = req.query.q ? `%${String(req.query.q).replace(/[%_]/g, '')}%` : null;
  let sql = 'SELECT * FROM users WHERE 1=1';
  const p = [];
  if (role) { sql += ' AND role = ?'; p.push(role); }
  if (q) { sql += ' AND (name LIKE ? OR phone LIKE ?)'; p.push(q, q); }
  const rows = ctx.db.prepare(sql + ' ORDER BY id DESC LIMIT 300').all(...p);
  res.json(rows.map((u) => {
    const d = u.role === 'driver' ? ctx.db.prepare('SELECT * FROM drivers WHERE user_id = ?').get(u.id) : null;
    return { id: u.id, name: u.name, phone: u.phone, role: u.role, balance: u.balance, isActive: !!u.is_active, createdAt: u.created_at, driver: d ? publicDriver(d) : null };
  }));
});

r.patch('/users/:id', (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const u = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw notFound();
  if (u.id === req.user.id) throw bad('Tidak bisa mengubah akun sendiri');
  if (req.body.isActive !== undefined) {
    if (!req.body.isActive && u.role === 'driver') {
      const d = ctx.db.prepare('SELECT status FROM drivers WHERE user_id = ?').get(id);
      if (d.status === 'busy') throw conflict('Driver sedang membawa pesanan');
      ctx.db.prepare(`UPDATE drivers SET status = 'offline' WHERE user_id = ?`).run(id);
    }
    ctx.db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(req.body.isActive ? 1 : 0, id);
  }
  if (req.body.approved !== undefined && u.role === 'driver') {
    ctx.db.prepare('UPDATE drivers SET approved = ? WHERE user_id = ?').run(req.body.approved ? 1 : 0, id);
    if (!req.body.approved) ctx.db.prepare(`UPDATE drivers SET status = 'offline' WHERE user_id = ? AND status = 'online'`).run(id);
    emitToUser(id, 'toast', { message: req.body.approved ? 'Akun driver kamu sudah diverifikasi. Selamat bekerja!' : 'Verifikasi akun driver dicabut' });
  }
  res.json({ ok: true });
});

r.get('/drivers/live', (_req, res) => {
  res.json(ctx.db.prepare(`SELECT d.*, u.name FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.status != 'offline' AND d.lat IS NOT NULL`).all()
    .map((d) => ({ id: d.user_id, name: d.name, ...publicDriver(d) })));
});

r.get('/promos', (_req, res) => res.json(ctx.db.prepare('SELECT * FROM promos ORDER BY rowid DESC').all()));

r.post('/promos', (req, res) => {
  const code = str(req.body.code, 'Kode', { min: 3, max: 20 }).toUpperCase();
  if (!/^[A-Z0-9]+$/.test(code)) throw bad('Kode hanya huruf/angka');
  if (ctx.db.prepare('SELECT 1 FROM promos WHERE code = ?').get(code)) throw conflict('Kode promo sudah ada');
  const type = oneOf(req.body.type, 'Tipe', ['flat', 'percent']);
  const value = int(req.body.value, 'Nilai', { min: 1, max: type === 'percent' ? 100 : 1000000 });
  const service = req.body.service ? oneOf(req.body.service, 'Layanan', Object.keys(SERVICES)) : null;
  ctx.db.prepare(`INSERT INTO promos (code, title, description, type, value, max_discount, min_spend, service, quota) VALUES (?,?,?,?,?,?,?,?,?)`).run(
    code, str(req.body.title, 'Judul', { max: 80 }), str(req.body.description, 'Deskripsi', { max: 200, optional: true }) || '',
    type, value, int(req.body.maxDiscount, 'Maks diskon', { min: 0, optional: true }), int(req.body.minSpend, 'Min. transaksi', { min: 0, optional: true }) ?? 0,
    service, int(req.body.quota, 'Kuota', { min: 1, optional: true }));
  res.status(201).json(ctx.db.prepare('SELECT * FROM promos WHERE code = ?').get(code));
});

r.patch('/promos/:code', (req, res) => {
  const u = ctx.db.prepare('UPDATE promos SET active = ? WHERE code = ?').run(req.body.active ? 1 : 0, String(req.params.code));
  if (!u.changes) throw notFound();
  res.json({ ok: true });
});

r.get('/merchants', (_req, res) => res.json(ctx.db.prepare('SELECT * FROM merchants ORDER BY category, name').all()));

function merchantFields(b, partial) {
  const f = {};
  const opt = { optional: partial };
  if (!partial || b.name !== undefined) f.name = str(b.name, 'Nama', { min: 2, max: 80, ...opt });
  if (!partial || b.category !== undefined) f.category = oneOf(b.category, 'Kategori', ['food', 'mart']);
  if (b.tags !== undefined) f.tags = str(b.tags, 'Tag', { max: 120, optional: true }) || '';
  if (!partial || b.address !== undefined) f.address = str(b.address, 'Alamat', { min: 3, max: 200, ...opt });
  if (b.image !== undefined) f.image = str(b.image, 'Ikon', { max: 8, optional: true }) || '🍽️';
  if (!partial || b.lat !== undefined || b.lng !== undefined) {
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) throw bad('Koordinat tidak valid');
    f.lat = lat; f.lng = lng;
  }
  if (b.isOpen !== undefined) f.is_open = b.isOpen ? 1 : 0;
  for (const k of Object.keys(f)) if (f[k] === null) delete f[k];
  return f;
}

function productFields(b, partial) {
  const f = {};
  if (!partial || b.name !== undefined) f.name = str(b.name, 'Nama produk', { min: 2, max: 80 });
  if (b.description !== undefined) f.description = str(b.description, 'Deskripsi', { max: 200, optional: true }) || '';
  if (!partial || b.price !== undefined) f.price = int(b.price, 'Harga', { min: 500, max: 10000000 });
  if (b.image !== undefined) f.image = str(b.image, 'Ikon', { max: 8, optional: true }) || '🍱';
  if (b.isAvailable !== undefined) f.is_available = b.isAvailable ? 1 : 0;
  return f;
}

const setClause = (f) => Object.keys(f).map((k) => `${k} = ?`).join(', ');

r.post('/merchants', (req, res) => {
  const f = merchantFields(req.body, false);
  const cols = Object.keys(f);
  const info = ctx.db.prepare(`INSERT INTO merchants (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(f));
  res.status(201).json(ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(info.lastInsertRowid));
});

r.patch('/merchants/:id', (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const f = merchantFields(req.body, true);
  if (!Object.keys(f).length) throw bad('Tidak ada perubahan');
  const u = ctx.db.prepare(`UPDATE merchants SET ${setClause(f)} WHERE id = ?`).run(...Object.values(f), id);
  if (!u.changes) throw notFound();
  res.json(ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(id));
});

r.get('/merchants/:id/products', (req, res) => {
  res.json(ctx.db.prepare('SELECT * FROM products WHERE merchant_id = ? ORDER BY id').all(int(req.params.id, 'id', { min: 1 })));
});

r.post('/merchants/:id/products', (req, res) => {
  const mid = int(req.params.id, 'id', { min: 1 });
  if (!ctx.db.prepare('SELECT 1 FROM merchants WHERE id = ?').get(mid)) throw notFound('Merchant tidak ditemukan');
  const f = { merchant_id: mid, ...productFields(req.body, false) };
  const cols = Object.keys(f);
  const info = ctx.db.prepare(`INSERT INTO products (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(f));
  res.status(201).json(ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid));
});

r.patch('/products/:id', (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const f = productFields(req.body, true);
  if (!Object.keys(f).length) throw bad('Tidak ada perubahan');
  const u = ctx.db.prepare(`UPDATE products SET ${setClause(f)} WHERE id = ?`).run(...Object.values(f), id);
  if (!u.changes) throw notFound();
  res.json(ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(id));
});

export default r;
