import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireAuth, publicDriver } from '../auth.js';
import { bad, conflict, forbidden, int, notFound, oneOf, str } from '../errors.js';
import { serializeOrder, getOrderRow, cancelByCustomer, freezeOrder } from '../orders.js';
import { SERVICES } from '../pricing.js';
import { emitToUser, emitAdmins } from '../realtime.js';
import { serializeIncident, incidentDetail, addNote, addIncidentPhoto, blockPair } from '../safety.js';
import { postTx } from '../wallet.js';
import { tx } from '../db.js';
import { signedUrl } from '../files.js';
import { DOC_TYPES } from './driver.js';
import { audit } from '../settings.js';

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
    incidentsOpen: one(`SELECT COUNT(*) n FROM incidents WHERE status != 'resolved'`).n,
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
  res.json(ctx.db.prepare(sql + ' ORDER BY id DESC LIMIT 200').all(...params).map((o) => serializeOrder(o, 'admin')));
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
  if (u.role === 'admin') throw forbidden('Akun admin hanya bisa diatur root lewat menu Admin & Root');
  if (req.body.isActive !== undefined) {
    if (!req.body.isActive && u.role === 'driver') {
      const d = ctx.db.prepare('SELECT status FROM drivers WHERE user_id = ?').get(id);
      if (d.status === 'busy') throw conflict('Driver sedang membawa pesanan');
      ctx.db.prepare(`UPDATE drivers SET status = 'offline' WHERE user_id = ?`).run(id);
    }
    ctx.db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(req.body.isActive ? 1 : 0, id);
  }
  if (req.body.approved !== undefined && u.role === 'driver') {
    if (req.body.approved) {
      const have = ctx.db.prepare('SELECT COUNT(*) n FROM driver_documents WHERE user_id = ?').get(id).n;
      const d = ctx.db.prepare('SELECT approved FROM drivers WHERE user_id = ?').get(id);
      if (!d.approved && have < DOC_TYPES.length) throw conflict('Dokumen driver belum lengkap (KTP, SIM, STNK, foto diri)');
    }
    ctx.db.prepare('UPDATE drivers SET approved = ? WHERE user_id = ?').run(req.body.approved ? 1 : 0, id);
    if (!req.body.approved) ctx.db.prepare(`UPDATE drivers SET status = 'offline' WHERE user_id = ? AND status = 'online'`).run(id);
    emitToUser(id, 'toast', { message: req.body.approved ? 'Akun driver kamu sudah diverifikasi. Selamat bekerja!' : 'Verifikasi akun driver dicabut' });
  }
  audit(req.user.id, 'user.update', { id, isActive: req.body.isActive, approved: req.body.approved });
  res.json({ ok: true });
});

r.get('/users/:id/documents', (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const rows = ctx.db.prepare('SELECT * FROM driver_documents WHERE user_id = ?').all(id);
  res.json(DOC_TYPES.map((type) => {
    const d = rows.find((x) => x.type === type);
    return { type, uploaded: !!d, uploadedAt: d?.uploaded_at ?? null, url: d ? signedUrl(d.file) : null };
  }));
});

// ---------------------------------------------------------------- incidents (safety console)

const incidentRow = (id) => {
  const i = ctx.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id);
  if (!i) throw notFound('Insiden tidak ditemukan');
  return i;
};
const party = (id) => {
  if (!id) return null;
  const u = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return u && { id: u.id, name: u.name, phone: u.phone, role: u.role, isActive: !!u.is_active,
    emergencyContact: u.emergency_phone ? { name: u.emergency_name, phone: u.emergency_phone } : null };
};
const pushIncident = (id) => {
  const data = serializeIncident(ctx.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id));
  emitAdmins('incident:update', data);
  return data;
};

r.get('/incidents', (req, res) => {
  const q = req.query.status;
  const where = q === 'open' ? `WHERE status != 'resolved'` : q ? 'WHERE status = ?' : '';
  const params = q && q !== 'open' ? [oneOf(q, 'Status', ['handling', 'claim', 'resolved'])] : [];
  res.json(ctx.db.prepare(`SELECT * FROM incidents ${where} ORDER BY CASE status WHEN 'resolved' THEN 1 ELSE 0 END, id DESC LIMIT 200`)
    .all(...params).map(serializeIncident));
});

r.get('/incidents/:id', (req, res) => {
  const inc = incidentRow(int(req.params.id, 'id', { min: 1 }));
  const o = inc.order_id ? getOrderRow(inc.order_id) : null;
  const out = incidentDetail(inc, { admin: true });
  out.order = o ? serializeOrder(o, 'admin') : null;
  out.customer = party(o?.customer_id ?? (inc.reporter_role === 'customer' ? inc.reporter_id : null));
  out.driver = party(o?.driver_id ?? (inc.reporter_role === 'driver' ? inc.reporter_id : null));
  out.trail = o ? ctx.db.prepare('SELECT lat, lng, speed_kmh AS speed, recorded_at AS t FROM order_locations WHERE order_id = ? ORDER BY id').all(o.id) : [];
  out.messages = o ? ctx.db.prepare(`SELECT m.body, m.created_at AS createdAt, u.name AS sender FROM messages m JOIN users u ON u.id = m.sender_id
    WHERE m.order_id = ? ORDER BY m.id`).all(o.id) : [];
  out.compensations = ctx.db.prepare(`SELECT t.amount, t.description, t.created_at AS createdAt, u.name FROM transactions t
    JOIN users u ON u.id = t.user_id WHERE t.type = 'compensation' AND t.ref = ? ORDER BY t.id`).all(`INC-${inc.id}`);
  res.json(out);
});

const STATUS_LABEL = { open: 'Baru', handling: 'Sedang ditangani', claim: 'Proses klaim/asuransi', resolved: 'Selesai' };

r.patch('/incidents/:id', (req, res) => {
  const inc = incidentRow(int(req.params.id, 'id', { min: 1 }));
  const status = oneOf(req.body.status, 'Status', Object.keys(STATUS_LABEL));
  ctx.db.prepare(`UPDATE incidents SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, inc.id);
  addNote(inc.id, req.user.id, `Status diubah menjadi "${STATUS_LABEL[status]}".`);
  if (inc.reporter_id) emitToUser(inc.reporter_id, 'toast', { message: `Laporan #${inc.id}: ${STATUS_LABEL[status]}` });
  const o = inc.order_id ? getOrderRow(inc.order_id) : null;
  for (const uid of new Set([o?.customer_id, o?.driver_id, inc.reporter_id].filter(Boolean))) {
    emitToUser(uid, 'incident:status', { id: inc.id, orderId: inc.order_id, status });
  }
  res.json(pushIncident(inc.id));
});

r.post('/incidents/:id/notes', (req, res) => {
  const inc = incidentRow(int(req.params.id, 'id', { min: 1 }));
  addNote(inc.id, req.user.id, str(req.body.body, 'Catatan', { min: 2, max: 2000 }));
  pushIncident(inc.id);
  res.status(201).json(incidentDetail(incidentRow(inc.id), { admin: true }));
});

r.post('/incidents/:id/photos', (req, res) => {
  res.status(201).json(addIncidentPhoto(req.user, int(req.params.id, 'id', { min: 1 }), req.body?.image, { admin: true }));
});

r.post('/incidents/:id/freeze', (req, res) => {
  const inc = incidentRow(int(req.params.id, 'id', { min: 1 }));
  if (!inc.order_id || !freezeOrder(inc.order_id, 'Dibekukan admin karena insiden')) throw conflict('Pesanan tidak sedang berjalan');
  addNote(inc.id, req.user.id, 'Pesanan dibekukan oleh admin.');
  res.json(pushIncident(inc.id));
});

// Goodwill / insurance payout to a party of the trip, credited to their ProjekPay wallet.
r.post('/incidents/:id/compensate', (req, res) => {
  const inc = incidentRow(int(req.params.id, 'id', { min: 1 }));
  const o = inc.order_id ? getOrderRow(inc.order_id) : null;
  const userId = int(req.body.userId, 'Penerima', { min: 1 });
  if (!o || (o.customer_id !== userId && o.driver_id !== userId)) throw bad('Penerima harus penumpang atau driver pesanan ini');
  const amount = int(req.body.amount, 'Nominal', { min: 1000, max: 10000000 });
  const note = str(req.body.note, 'Keterangan', { max: 200, optional: true });
  tx(ctx.db, () => {
    postTx(userId, 'compensation', amount, `Kompensasi insiden #${inc.id}${note ? ` — ${note}` : ''}`, `INC-${inc.id}`);
    addNote(inc.id, req.user.id, `Kompensasi Rp${amount.toLocaleString('id-ID')} ke ${party(userId).name}${note ? ` (${note})` : ''}.`);
    audit(req.user.id, 'incident.compensate', { incident: inc.id, userId, amount });
  });
  emitToUser(userId, 'wallet:update', {});
  emitToUser(userId, 'toast', { message: 'Kompensasi dari Projek telah masuk ke ProjekPay kamu' });
  res.json(pushIncident(inc.id));
});

// Never match these two again (suspending an account stays available via PATCH /users/:id).
r.post('/incidents/:id/block', (req, res) => {
  const inc = incidentRow(int(req.params.id, 'id', { min: 1 }));
  const o = inc.order_id ? getOrderRow(inc.order_id) : null;
  if (!o?.driver_id) throw bad('Insiden ini tidak melibatkan driver');
  blockPair(o.customer_id, o.driver_id, `Insiden #${inc.id}`);
  addNote(inc.id, req.user.id, 'Penumpang dan driver tidak akan dipertemukan lagi.');
  res.json(pushIncident(inc.id));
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
