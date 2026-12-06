import { Router } from 'express';
import { ctx } from '../ctx.js';
import { SERVICES, evaluatePromo, haversineKm } from '../pricing.js';
import { int, notFound, str } from '../errors.js';
import { requireAuth } from '../auth.js';

const r = Router();

const like = (q) => `%${String(q || '').trim().replace(/[%_]/g, '')}%`;

const merchantOut = (m, from) => ({
  id: m.id, name: m.name, category: m.category, tags: m.tags, address: m.address, lat: m.lat, lng: m.lng,
  image: m.image, rating: m.rating, isOpen: !!m.is_open,
  distanceKm: from ? Math.round(haversineKm(from, m) * 1.3 * 10) / 10 : undefined,
});

function fromQuery(q) {
  const lat = Number(q.lat), lng = Number(q.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && q.lat !== undefined ? { lat, lng } : null;
}

r.get('/services', (_req, res) => {
  res.json(Object.entries(SERVICES).map(([key, s]) => ({ key, name: s.name, label: s.label, kind: s.kind, vehicle: s.vehicle || null })));
});

r.get('/places', (req, res) => {
  const q = String(req.query.q || '');
  const rows = q
    ? ctx.db.prepare('SELECT * FROM places WHERE name LIKE ? OR address LIKE ? ORDER BY name LIMIT 20').all(like(q), like(q))
    : ctx.db.prepare('SELECT * FROM places ORDER BY name LIMIT 20').all();
  res.json(rows);
});

r.get('/merchants', (req, res) => {
  const from = fromQuery(req.query);
  const params = [];
  let sql = 'SELECT * FROM merchants WHERE 1=1';
  if (req.query.category) { sql += ' AND category = ?'; params.push(String(req.query.category)); }
  if (req.query.q) { sql += ' AND (name LIKE ? OR tags LIKE ?)'; params.push(like(req.query.q), like(req.query.q)); }
  const rows = ctx.db.prepare(sql + ' ORDER BY is_open DESC, rating DESC').all(...params).map((m) => merchantOut(m, from));
  if (from) rows.sort((a, b) => (b.isOpen - a.isOpen) || a.distanceKm - b.distanceKm);
  res.json(rows);
});

r.get('/merchants/:id', (req, res) => {
  const m = ctx.db.prepare('SELECT * FROM merchants WHERE id = ?').get(int(req.params.id, 'id', { min: 1 }));
  if (!m) throw notFound('Merchant tidak ditemukan');
  const products = ctx.db.prepare('SELECT * FROM products WHERE merchant_id = ? ORDER BY id').all(m.id)
    .map((p) => ({ id: p.id, name: p.name, description: p.description, price: p.price, image: p.image, isAvailable: !!p.is_available }));
  res.json({ ...merchantOut(m, fromQuery(req.query)), products });
});

r.get('/promos', (_req, res) => {
  const rows = ctx.db.prepare('SELECT * FROM promos WHERE active = 1 AND (quota IS NULL OR used < quota) ORDER BY rowid').all();
  res.json(rows.map((p) => ({ code: p.code, title: p.title, description: p.description, type: p.type, value: p.value,
    maxDiscount: p.max_discount, minSpend: p.min_spend, service: p.service, serviceName: p.service ? SERVICES[p.service]?.name : null })));
});

r.post('/promos/check', requireAuth(), (req, res) => {
  const code = str(req.body.code, 'Kode promo', { max: 30 }).toUpperCase();
  const subtotal = int(req.body.subtotal, 'Subtotal', { min: 0 });
  const promo = ctx.db.prepare('SELECT * FROM promos WHERE code = ?').get(code);
  const discount = evaluatePromo(promo, String(req.body.service || ''), subtotal);
  res.json({ code, discount, title: promo.title });
});

r.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ services: [], merchants: [], products: [] });
  const ql = q.toLowerCase();
  const services = Object.entries(SERVICES)
    .filter(([k, s]) => k.includes(ql) || s.name.toLowerCase().includes(ql) || s.label.toLowerCase().includes(ql))
    .map(([key, s]) => ({ key, name: s.name, label: s.label }));
  const merchants = ctx.db.prepare('SELECT * FROM merchants WHERE name LIKE ? OR tags LIKE ? LIMIT 10').all(like(q), like(q)).map((m) => merchantOut(m));
  const products = ctx.db.prepare(`SELECT p.id, p.name, p.price, p.image, m.id AS merchantId, m.name AS merchantName, m.category
    FROM products p JOIN merchants m ON m.id = p.merchant_id WHERE p.name LIKE ? LIMIT 15`).all(like(q));
  res.json({ services, merchants, products });
});

export default r;
