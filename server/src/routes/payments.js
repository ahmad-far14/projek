import { Router } from 'express';
import { HttpError } from '../errors.js';
import { midtransEnabled, validSignature, applyStatus } from '../payments.js';

const r = Router();

// Midtrans HTTP notification (set this URL in the Midtrans dashboard: <PUBLIC_URL>/api/payments/midtrans/notification)
r.post('/midtrans/notification', (req, res) => {
  if (!midtransEnabled()) throw new HttpError(404, 'Midtrans tidak aktif');
  if (!validSignature(req.body || {})) throw new HttpError(403, 'Signature tidak valid');
  const t = applyStatus(req.body);
  res.json({ ok: true, status: t.status });
});

export default r;
