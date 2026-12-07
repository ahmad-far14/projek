import { Router } from 'express';
import crypto from 'node:crypto';
import { ctx } from '../ctx.js';
import { tx } from '../db.js';
import { requireAuth } from '../auth.js';
import { bad, int, notFound, oneOf, phone, str, HttpError } from '../errors.js';
import { postTx } from '../wallet.js';
import { newOrderCode, getOrderRow, emitOrder, serializeOrder } from '../orders.js';
import { SERVICES } from '../pricing.js';

// Digital products are fulfilled instantly and always paid with ProjekPay.
// Provider calls (operator top-up, PLN, PDAM, ticketing) are simulated here.
const r = Router();
r.use(requireAuth('customer'));
r.use((_req, _res, next) => next(ctx.config.allowSimulation ? undefined : new HttpError(503, 'Layanan ini belum tersedia')));

const PREFIX = {
  Telkomsel: ['0811', '0812', '0813', '0821', '0822', '0823', '0851', '0852', '0853'],
  Indosat: ['0814', '0815', '0816', '0855', '0856', '0857', '0858'],
  XL: ['0817', '0818', '0819', '0859', '0877', '0878'],
  Axis: ['0831', '0832', '0833', '0838'],
  Tri: ['0895', '0896', '0897', '0898', '0899'],
  Smartfren: ['0881', '0882', '0883', '0884', '0885', '0886', '0887', '0888', '0889'],
};
export function detectOperator(ph) {
  for (const [op, list] of Object.entries(PREFIX)) if (list.some((p) => ph.startsWith(p))) return op;
  return null;
}

const PULSA = [5000, 10000, 20000, 25000, 50000, 100000].map((n) => ({ id: `P${n}`, type: 'pulsa', name: `Pulsa ${n / 1000}rb`, nominal: n, price: n + 1500 }));
const DATA = [
  { id: 'D2', type: 'data', name: 'Data 2GB / 7 hari', price: 15000 },
  { id: 'D6', type: 'data', name: 'Data 6GB / 30 hari', price: 45000 },
  { id: 'D15', type: 'data', name: 'Data 15GB / 30 hari', price: 85000 },
  { id: 'D30', type: 'data', name: 'Data 30GB / 30 hari', price: 125000 },
];

const BILLS = {
  pln: { name: 'PLN Pascabayar', min: 8, max: 12 },
  pdam: { name: 'PDAM', min: 8, max: 12 },
  bpjs: { name: 'BPJS Kesehatan', min: 8, max: 16 },
  internet: { name: 'Internet & TV', min: 8, max: 14 },
};

export const EVENTS = [
  { id: 1, name: 'Konser Musik Senja', venue: 'Istora Senayan, Jakarta', date: '2027-01-16', price: 350000, image: '🎤' },
  { id: 2, name: 'Festival Kuliner Nusantara', venue: 'JIExpo Kemayoran', date: '2027-01-23', price: 50000, image: '🍢' },
  { id: 3, name: 'Stand Up Comedy Night', venue: 'Taman Ismail Marzuki', date: '2027-02-06', price: 150000, image: '🎭' },
  { id: 4, name: 'Taman Hiburan – Tiket Terusan', venue: 'Ancol, Jakarta Utara', date: '2027-12-31', price: 275000, image: '🎢' },
  { id: 5, name: 'Bioskop – Film Pilihan', venue: 'Bioskop terdekat', date: '2027-12-31', price: 50000, image: '🎬' },
];

function billFor(type, number) {
  // Deterministic fake bill so repeated inquiries return the same amount.
  const h = crypto.createHash('sha256').update(`${type}:${number}`).digest();
  const amount = 50000 + (h.readUInt32BE(0) % 450) * 1000;
  const names = ['Budi', 'Siti', 'Andi', 'Dewi', 'Rizky', 'Ayu', 'Joko', 'Rina'];
  return { amount, adminFee: 2500, customerName: `${names[h[4] % names.length]} ${number.slice(-4)}`, period: new Date().toISOString().slice(0, 7) };
}

function digitalOrder(user, service, total, meta, items) {
  if (SERVICES[service].enabled === false) throw bad(`${SERVICES[service].name} sedang tidak tersedia`);
  const code = newOrderCode();
  const id = tx(ctx.db, () => {
    const res = ctx.db.prepare(`INSERT INTO orders (code, service, customer_id, status, items_total, total, payment_method, meta, completed_at)
      VALUES (?,?,?, 'completed', ?, ?, 'wallet', ?, datetime('now'))`).run(code, service, user.id, total, total, JSON.stringify(meta));
    const oid = Number(res.lastInsertRowid);
    const ins = ctx.db.prepare('INSERT INTO order_items (order_id, name, price, qty) VALUES (?,?,?,?)');
    for (const it of items) ins.run(oid, it.name, it.price, it.qty);
    postTx(user.id, 'payment', -total, `Pembayaran ${SERVICES[service].name}`, code);
    return oid;
  });
  emitOrder(getOrderRow(id));
  return serializeOrder(getOrderRow(id), 'customer');
}

r.get('/pulsa/products', (req, res) => {
  const ph = req.query.phone ? phone(req.query.phone) : null;
  res.json({ operator: ph ? detectOperator(ph) : null, pulsa: PULSA, data: DATA });
});

r.post('/pulsa', (req, res) => {
  const ph = phone(req.body.phone);
  const operator = detectOperator(ph);
  if (!operator) throw bad('Operator nomor ini tidak dikenali');
  const product = [...PULSA, ...DATA].find((p) => p.id === req.body.productId);
  if (!product) throw bad('Produk tidak ditemukan');
  const sn = crypto.randomBytes(8).toString('hex').toUpperCase();
  res.status(201).json(digitalOrder(req.user, 'pulsa', product.price,
    { phone: ph, operator, product: product.name, serialNumber: sn }, [{ name: `${product.name} – ${operator}`, price: product.price, qty: 1 }]));
});

r.get('/tagihan/types', (_req, res) => res.json(Object.entries(BILLS).map(([key, b]) => ({ key, name: b.name }))));

r.post('/tagihan/inquiry', (req, res) => {
  const type = oneOf(req.body.type, 'Jenis tagihan', Object.keys(BILLS));
  const number = str(req.body.number, 'Nomor pelanggan', { min: BILLS[type].min, max: BILLS[type].max });
  if (!/^\d+$/.test(number)) throw bad('Nomor pelanggan hanya angka');
  const bill = billFor(type, number);
  const paid = ctx.db.prepare(`SELECT 1 FROM orders WHERE service = 'tagihan' AND status = 'completed'
    AND json_extract(meta,'$.type') = ? AND json_extract(meta,'$.number') = ? AND json_extract(meta,'$.period') = ?`).get(type, number, bill.period);
  res.json({ type, typeName: BILLS[type].name, number, ...bill, total: bill.amount + bill.adminFee, alreadyPaid: !!paid });
});

r.post('/tagihan/pay', (req, res) => {
  const type = oneOf(req.body.type, 'Jenis tagihan', Object.keys(BILLS));
  const number = str(req.body.number, 'Nomor pelanggan', { min: BILLS[type].min, max: BILLS[type].max });
  if (!/^\d+$/.test(number)) throw bad('Nomor pelanggan hanya angka');
  const bill = billFor(type, number);
  const paid = ctx.db.prepare(`SELECT 1 FROM orders WHERE service = 'tagihan' AND status = 'completed'
    AND json_extract(meta,'$.type') = ? AND json_extract(meta,'$.number') = ? AND json_extract(meta,'$.period') = ?`).get(type, number, bill.period);
  if (paid) throw bad('Tagihan periode ini sudah dibayar');
  const total = bill.amount + bill.adminFee;
  res.status(201).json(digitalOrder(req.user, 'tagihan', total,
    { type, typeName: BILLS[type].name, number, customerName: bill.customerName, period: bill.period, ref: crypto.randomBytes(6).toString('hex').toUpperCase() },
    [{ name: `${BILLS[type].name} ${bill.period}`, price: bill.amount, qty: 1 }, { name: 'Biaya admin', price: bill.adminFee, qty: 1 }]));
});

r.get('/tiket/events', (_req, res) => res.json(EVENTS));

r.post('/tiket', (req, res) => {
  const ev = EVENTS.find((e) => e.id === Number(req.body.eventId));
  if (!ev) throw notFound('Event tidak ditemukan');
  const qty = int(req.body.qty, 'Jumlah tiket', { min: 1, max: 10 });
  const codes = Array.from({ length: qty }, () => 'TKT-' + crypto.randomBytes(4).toString('hex').toUpperCase());
  res.status(201).json(digitalOrder(req.user, 'tiket', ev.price * qty,
    { eventId: ev.id, event: ev.name, venue: ev.venue, date: ev.date, ticketCodes: codes }, [{ name: ev.name, price: ev.price, qty }]));
});

export default r;
