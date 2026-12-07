import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireAuth } from '../auth.js';
import { int, oneOf } from '../errors.js';
import {
  serializePlan, serializeSub, buyPlan, setAutoRenew, cancelSub, createPlan, updatePlan,
  commuteQuote, createCommute, commuteDetail, listCommutes, skipTrip, cancelCommute, resetRegularDriver, serializeCommute,
} from '../subscriptions.js';
import { serializeDriverPlan, serializeDriverSub, createDriverPlan, updateDriverPlan, cancelDriverSub } from '../driverPlans.js';

const id = (v) => int(v, 'id', { min: 1 });

// ---------- customer ----------
const r = Router();
r.use(requireAuth('customer'));

r.get('/', (req, res) => {
  const s = ctx.settings.subscription;
  res.json({
    features: { plans: !!s.plansEnabled, commute: !!s.commuteEnabled },
    commuteDiscountPct: s.commuteDiscountPct,
    commuteMaxWeeks: s.commuteMaxWeeks,
    plans: s.plansEnabled ? ctx.db.prepare('SELECT * FROM sub_plans WHERE active = 1 ORDER BY price').all().map(serializePlan) : [],
    mine: ctx.db.prepare(`SELECT * FROM subscriptions WHERE user_id = ? ORDER BY (status = 'active') DESC, id DESC LIMIT 20`).all(req.user.id).map((x) => serializeSub(x)),
    commutes: listCommutes(req.user.id),
  });
});

r.post('/plans/:id/buy', (req, res) => res.status(201).json(buyPlan(req.user, id(req.params.id), { autoRenew: req.body.autoRenew === true })));
r.patch('/mine/:id', (req, res) => res.json(setAutoRenew(req.user, id(req.params.id), req.body.autoRenew === true)));

r.post('/commutes/quote', async (req, res) => {
  const q = await commuteQuote(req.user, req.body);
  res.json({ ...q, trips: q.trips.slice(0, 60) });
});
r.post('/commutes', async (req, res) => res.status(201).json(await createCommute(req.user, req.body)));
r.get('/commutes/:id', (req, res) => res.json(commuteDetail(id(req.params.id), req.user)));
r.post('/commutes/:id/trips/:tripId/skip', (req, res) => res.json(skipTrip(req.user, id(req.params.id), id(req.params.tripId))));
r.post('/commutes/:id/cancel', (req, res) => res.json(cancelCommute(id(req.params.id), req.user)));
r.post('/commutes/:id/reset-driver', (req, res) => res.json(resetRegularDriver(req.user, id(req.params.id))));

export default r;

// ---------- admin ----------
export const adminSubscriptionRoutes = Router();
const a = adminSubscriptionRoutes;
a.use(requireAuth('admin'));

a.get('/summary', (_req, res) => {
  const one = (sql) => ctx.db.prepare(sql).get().n;
  res.json({
    activeSubs: one(`SELECT COUNT(*) n FROM subscriptions WHERE status = 'active' AND ends_at > datetime('now')`),
    subRevenue30d: one(`SELECT COALESCE(SUM(price),0) n FROM subscriptions WHERE created_at >= datetime('now','-30 days')`),
    activeCommutes: one(`SELECT COUNT(*) n FROM commutes WHERE status = 'active'`),
    commuteRevenue30d: one(`SELECT COALESCE(SUM(total),0) n FROM commutes WHERE created_at >= datetime('now','-30 days')`),
    activeDriverSubs: one(`SELECT COUNT(*) n FROM driver_subs WHERE status = 'active' AND ends_at > datetime('now')`),
    driverSubRevenue30d: one(`SELECT COALESCE(SUM(price),0) n FROM driver_subs WHERE created_at >= datetime('now','-30 days')`),
    tripsUpcoming: one(`SELECT COUNT(*) n FROM commute_trips t JOIN commutes c ON c.id = t.commute_id WHERE c.status = 'active' AND t.status = 'scheduled'`),
  });
});

a.get('/plans', (_req, res) => res.json(ctx.db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM subscriptions s WHERE s.plan_id = p.id AND s.status = 'active') AS subscribers
  FROM sub_plans p ORDER BY active DESC, price`).all().map((p) => ({ ...serializePlan(p), subscribers: p.subscribers }))));
a.post('/plans', (req, res) => res.status(201).json(createPlan(req.body, req.user)));
a.patch('/plans/:id', (req, res) => res.json(updatePlan(id(req.params.id), req.body, req.user)));

a.get('/subs', (req, res) => {
  const status = req.query.status ? oneOf(req.query.status, 'Status', ['active', 'expired', 'cancelled']) : null;
  const rows = ctx.db.prepare(`SELECT * FROM subscriptions ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 300`).all(...(status ? [status] : []));
  res.json(rows.map((s) => serializeSub(s, { withUser: true })));
});
a.post('/subs/:id/cancel', (req, res) => res.json(cancelSub(id(req.params.id), req.body.refund, req.user)));

a.get('/commutes', (req, res) => {
  const status = req.query.status ? oneOf(req.query.status, 'Status', ['active', 'cancelled', 'ended']) : null;
  const rows = ctx.db.prepare(`SELECT * FROM commutes ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 300`).all(...(status ? [status] : []));
  res.json(rows.map((c) => serializeCommute(c, { withUser: true })));
});
a.get('/commutes/:id', (req, res) => res.json(commuteDetail(id(req.params.id), req.user)));
a.post('/commutes/:id/cancel', (req, res) => res.json(cancelCommute(id(req.params.id), req.user, req.body.reason)));
a.post('/commutes/:id/reset-driver', (req, res) => res.json(resetRegularDriver(req.user, id(req.params.id))));

// Langganan driver
a.get('/driver-plans', (_req, res) => res.json(ctx.db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM driver_subs s WHERE s.plan_id = p.id AND s.status = 'active'
  AND s.ends_at > datetime('now')) AS subscribers FROM driver_plans p ORDER BY active DESC, price`).all().map((p) => ({ ...serializeDriverPlan(p), subscribers: p.subscribers }))));
a.post('/driver-plans', (req, res) => res.status(201).json(createDriverPlan(req.body, req.user)));
a.patch('/driver-plans/:id', (req, res) => res.json(updateDriverPlan(id(req.params.id), req.body, req.user)));
a.get('/driver-subs', (req, res) => {
  const status = req.query.status ? oneOf(req.query.status, 'Status', ['active', 'expired', 'cancelled']) : null;
  const rows = ctx.db.prepare(`SELECT * FROM driver_subs ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 300`).all(...(status ? [status] : []));
  res.json(rows.map((s) => serializeDriverSub(s, { withUser: true })));
});
a.post('/driver-subs/:id/cancel', (req, res) => res.json(cancelDriverSub(id(req.params.id), req.body.refund, req.user)));
