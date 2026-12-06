import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireAuth } from '../auth.js';
import { conflict, int, str, bad } from '../errors.js';
import { quote, createOrder, cancelByCustomer, rateOrder, serializeOrder, getOrderRow, assertParticipant } from '../orders.js';
import { emitToUser } from '../realtime.js';

const r = Router();
r.use(requireAuth());

const ACTIVE = `('searching','accepted','arrived','on_trip')`;

r.post('/estimate', requireAuth('customer'), async (req, res) => {
  const services = (Array.isArray(req.body.services) ? req.body.services : [req.body.service]).slice(0, 6);
  const out = [];
  for (const service of services) {
    const q = await quote(req.user.id, { ...req.body, service });
    out.push({ service: q.service, serviceName: q.serviceName, vehicle: q.vehicle, distanceKm: q.distanceKm, etaMin: q.etaMin,
      fare: q.fare, itemsTotal: q.itemsTotal, appFee: q.appFee, discount: q.discount, promoCode: q.promoCode, total: q.total, route: q.route });
  }
  res.json(out);
});

r.post('/', requireAuth('customer'), async (req, res) => {
  res.status(201).json(await createOrder(req.user, req.body));
});

r.get('/', (req, res) => {
  const col = req.user.role === 'driver' ? 'driver_id' : 'customer_id';
  const scope = req.query.scope === 'active' ? `AND status IN ${ACTIVE}` : req.query.scope === 'history' ? `AND status NOT IN ${ACTIVE}` : '';
  const rows = ctx.db.prepare(`SELECT * FROM orders WHERE ${col} = ? ${scope} ORDER BY id DESC LIMIT 100`).all(req.user.id);
  res.json(rows.map(serializeOrder));
});

r.get('/:id', (req, res) => {
  const o = getOrderRow(int(req.params.id, 'id', { min: 1 }));
  assertParticipant(o, req.user);
  res.json(serializeOrder(o));
});

r.post('/:id/cancel', requireAuth('customer'), (req, res) => {
  const reason = str(req.body?.reason, 'Alasan', { max: 200, optional: true });
  res.json(cancelByCustomer(int(req.params.id, 'id', { min: 1 }), req.user, reason));
});

r.post('/:id/rate', requireAuth('customer'), (req, res) => {
  res.json(rateOrder(int(req.params.id, 'id', { min: 1 }), req.user, req.body || {}));
});

const msgOut = (m) => ({ id: m.id, orderId: m.order_id, senderId: m.sender_id, body: m.body, createdAt: m.created_at });

r.get('/:id/messages', (req, res) => {
  const o = getOrderRow(int(req.params.id, 'id', { min: 1 }));
  assertParticipant(o, req.user);
  res.json(ctx.db.prepare('SELECT * FROM messages WHERE order_id = ? ORDER BY id').all(o.id).map(msgOut));
});

r.post('/:id/messages', (req, res) => {
  const o = getOrderRow(int(req.params.id, 'id', { min: 1 }));
  assertParticipant(o, req.user);
  if (req.user.role === 'admin') throw bad('Admin tidak bisa mengirim chat');
  if (!['accepted', 'arrived', 'on_trip'].includes(o.status)) throw conflict('Chat hanya tersedia selama pesanan berlangsung');
  const body = str(req.body?.body, 'Pesan', { max: 500 });
  const info = ctx.db.prepare('INSERT INTO messages (order_id, sender_id, body) VALUES (?,?,?)').run(o.id, req.user.id, body);
  const msg = msgOut(ctx.db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid));
  emitToUser(o.customer_id, 'chat:message', msg);
  emitToUser(o.driver_id, 'chat:message', msg);
  res.status(201).json(msg);
});

export default r;
