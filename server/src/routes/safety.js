import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { int } from '../errors.js';
import {
  triggerSos, reportIncident, listMyIncidents, getMyIncident, updateMyIncident, addIncidentPhoto,
  pendingChecks, answerCheck, trackInfo, INCIDENT_LABEL, REPORT_TYPES,
} from '../safety.js';

/** Public, unauthenticated: live trip page opened from a shared link. */
export const trackRoutes = Router();
trackRoutes.get('/:token', (req, res) => res.json(trackInfo(req.params.token)));

const r = Router();
r.use(requireAuth('customer', 'driver'));

r.get('/types', (_req, res) => res.json(REPORT_TYPES.map((key) => ({ key, label: INCIDENT_LABEL[key] }))));
r.post('/sos', (req, res) => res.status(201).json(triggerSos(req.user, req.body)));
r.get('/checks', (req, res) => res.json(pendingChecks(req.user.id)));
r.post('/checks/:id', (req, res) => res.json(answerCheck(req.user, int(req.params.id, 'id', { min: 1 }), req.body?.answer)));
r.get('/incidents', (req, res) => res.json(listMyIncidents(req.user)));
r.post('/incidents', (req, res) => res.status(201).json(reportIncident(req.user, req.body)));
r.get('/incidents/:id', (req, res) => res.json(getMyIncident(req.user, int(req.params.id, 'id', { min: 1 }))));
r.patch('/incidents/:id', (req, res) => res.json(updateMyIncident(req.user, int(req.params.id, 'id', { min: 1 }), req.body)));
r.post('/incidents/:id/photos', (req, res) => {
  res.status(201).json(addIncidentPhoto(req.user, int(req.params.id, 'id', { min: 1 }), req.body?.image));
});

export default r;
