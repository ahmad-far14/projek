/**
 * Trip safety: SOS / accident reports, incident records, emergency-contact alerts, live trip
 * sharing, GPS breadcrumbs and automatic check-ins (possible crash, long stop, route deviation,
 * lost signal). Unanswered check-ins escalate to the admin incident console and emergency contacts.
 */
import { ctx } from './ctx.js';
import { bad, notFound, conflict, int, oneOf, str } from './errors.js';
import { emitToUser, emitAdmins } from './realtime.js';
import { haversineKm, SERVICES } from './pricing.js';
import { sendMessage } from './sms.js';
import { getOrderRow, freezeOrder } from './orders.js';
import { saveImage, signedUrl } from './files.js';

export const INCIDENT_LABEL = {
  sos: 'Tombol darurat (SOS)',
  accident: 'Kecelakaan',
  harassment: 'Pelecehan / kekerasan',
  reckless: 'Mengemudi ugal-ugalan',
  fraud: 'Penipuan / tarif tidak sesuai',
  wrong_person: 'Driver/kendaraan tidak sesuai aplikasi',
  passenger_problem: 'Penumpang bermasalah',
  lost_item: 'Barang tertinggal',
  other: 'Lainnya',
  auto_crash: 'Otomatis: dugaan kecelakaan',
  auto_stop: 'Otomatis: berhenti terlalu lama',
  auto_deviation: 'Otomatis: rute menyimpang',
  auto_signal: 'Otomatis: sinyal driver hilang',
};
export const REPORT_TYPES = ['accident', 'harassment', 'reckless', 'fraud', 'wrong_person', 'passenger_problem', 'lost_item', 'other'];
const URGENT = new Set(['sos', 'accident', 'auto_crash', 'auto_stop', 'auto_deviation', 'auto_signal']);
// Emergencies both parties may see. SOS is excluded: it stays private to whoever pressed it.
const SHARED = [...URGENT].filter((t) => t !== 'sos');
const LIVE = ['accepted', 'arrived', 'on_trip'];

const CHECK_TEXT = {
  crash: 'Kendaraan terdeteksi berhenti mendadak. Apakah kamu baik-baik saja?',
  stop: 'Perjalananmu berhenti cukup lama. Apakah semuanya aman?',
  deviation: 'Perjalanan keluar dari rute yang disarankan. Apakah semuanya aman?',
  signal: 'Lokasi driver tidak terpantau beberapa menit. Apakah semuanya aman?',
};

const db = () => ctx.db;
const S = () => ctx.config.safety;
const userRow = (id) => (id ? db().prepare('SELECT * FROM users WHERE id = ?').get(id) : null);

// ---------------------------------------------------------------- incidents

export function serializeIncident(i) {
  if (!i) return null;
  const o = i.order_id ? getOrderRow(i.order_id) : null;
  const rep = userRow(i.reporter_id);
  return {
    id: i.id,
    orderId: i.order_id,
    orderCode: o?.code ?? null,
    orderStatus: o?.status ?? null,
    type: i.type,
    typeLabel: INCIDENT_LABEL[i.type] || i.type,
    urgent: URGENT.has(i.type),
    source: i.source,
    status: i.status,
    lat: i.lat,
    lng: i.lng,
    description: i.description,
    policeReportNo: i.police_report_no,
    hospital: i.hospital,
    reporter: rep ? { id: rep.id, name: rep.name, role: i.reporter_role } : { id: null, name: 'Sistem', role: 'system' },
    createdAt: i.created_at,
    updatedAt: i.updated_at,
  };
}

const incidentRow = (id) => db().prepare('SELECT * FROM incidents WHERE id = ?').get(id);

export function addNote(incidentId, authorId, body) {
  db().prepare('INSERT INTO incident_notes (incident_id, author_id, body) VALUES (?,?,?)').run(incidentId, authorId, body);
  db().prepare(`UPDATE incidents SET updated_at = datetime('now') WHERE id = ?`).run(incidentId);
}

function createIncident({ order, reporter, type, source = 'manual', lat = null, lng = null, description = null }) {
  const info = db().prepare(`INSERT INTO incidents (order_id, reporter_id, reporter_role, type, source, lat, lng, description)
    VALUES (?,?,?,?,?,?,?,?)`).run(order?.id ?? null, reporter?.id ?? null, reporter?.role ?? 'system', type, source, lat, lng, description);
  const inc = incidentRow(Number(info.lastInsertRowid));
  emitAdmins('incident:new', serializeIncident(inc));
  return inc;
}

/** Best guess of where the trip is right now: driver GPS, else the pickup point. */
function lastKnownLocation(order, fallback = {}) {
  if (Number.isFinite(fallback.lat) && Number.isFinite(fallback.lng)) return { lat: fallback.lat, lng: fallback.lng };
  if (order?.driver_id) {
    const d = db().prepare('SELECT lat, lng FROM drivers WHERE user_id = ?').get(order.driver_id);
    if (d?.lat != null) return { lat: d.lat, lng: d.lng };
  }
  if (order) return { lat: order.pickup_lat, lng: order.pickup_lng };
  return { lat: null, lng: null };
}

export function trackLink(order) {
  return ctx.config.publicUrl && order?.share_token ? `${ctx.config.publicUrl.replace(/\/$/, '')}/lacak/${order.share_token}` : null;
}

/** SMS/WhatsApp the emergency contacts of the given parties ('customer' | 'driver'). */
function notifyContacts(order, inc, parties) {
  for (const party of parties) {
    const u = userRow(party === 'customer' ? order?.customer_id : order?.driver_id);
    if (!u?.emergency_phone) continue;
    const maps = inc.lat != null ? `https://maps.google.com/?q=${inc.lat},${inc.lng}` : 'tidak diketahui';
    const link = trackLink(order);
    const text = `[Projek] DARURAT: ${u.name} — ${INCIDENT_LABEL[inc.type] || inc.type}` +
      `${order ? ` saat perjalanan ${order.code}` : ''}. Lokasi terakhir: ${maps}.` +
      `${link ? ` Pantau: ${link}.` : ''} Tim Projek sedang menangani. Bila perlu hubungi 112.`;
    sendMessage(u.emergency_phone, text).catch((e) => console.warn('[safety] gagal kirim ke kontak darurat:', e.message));
    addNote(inc.id, null, `Kontak darurat ${u.name} (${u.emergency_name || '-'}, ${u.emergency_phone}) diberi tahu.`);
  }
}

function liveOrderFor(user) {
  const col = user.role === 'driver' ? 'driver_id' : 'customer_id';
  return db().prepare(`SELECT * FROM orders WHERE ${col} = ? AND status IN ('accepted','arrived','on_trip') ORDER BY id DESC LIMIT 1`).get(user.id);
}

function partyOrder(user, orderId) {
  const o = getOrderRow(orderId);
  if (!o || (o.customer_id !== user.id && o.driver_id !== user.id)) throw notFound('Pesanan tidak ditemukan');
  return o;
}

function optCoord(v, max) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) > max) throw bad('Lokasi tidak valid');
  return n;
}

/** Panic button (kind 'sos') or "I've had an accident" (kind 'accident'). */
export function triggerSos(user, body = {}) {
  const kind = oneOf(body.kind || 'sos', 'Jenis', ['sos', 'accident']);
  const lat = optCoord(body.lat, 90);
  const lng = optCoord(body.lng, 180);
  const description = str(body.description, 'Keterangan', { max: 1000, optional: true });
  const order = body.orderId ? partyOrder(user, int(body.orderId, 'Pesanan', { min: 1 })) : liveOrderFor(user) || null;

  // Pressing the button repeatedly must not spam admins/contacts: reuse a fresh open incident.
  const dup = db().prepare(`SELECT * FROM incidents WHERE reporter_id = ? AND type = ? AND status != 'resolved'
    AND (order_id IS ? OR order_id = ?) AND created_at >= datetime('now', '-10 minutes') ORDER BY id DESC LIMIT 1`)
    .get(user.id, kind, order?.id ?? null, order?.id ?? null);
  if (dup) {
    if (lat != null) db().prepare(`UPDATE incidents SET lat = ?, lng = ?, updated_at = datetime('now') WHERE id = ?`).run(lat, lng, dup.id);
    return serializeIncident(incidentRow(dup.id));
  }

  const loc = lastKnownLocation(order, { lat, lng });
  const inc = createIncident({ order, reporter: user, type: kind, ...loc, description });
  addNote(inc.id, null, `${kind === 'sos' ? 'Tombol SOS' : 'Laporan kecelakaan'} ditekan oleh ${user.role === 'driver' ? 'driver' : 'penumpang'} ${user.name}.`);
  if (kind === 'accident' && order) {
    if (freezeOrder(order.id, 'Kecelakaan dilaporkan')) addNote(inc.id, null, 'Pesanan dibekukan otomatis, dana penumpang dikembalikan, driver dinonaktifkan sementara.');
    const other = user.id === order.customer_id ? order.driver_id : order.customer_id;
    if (other) emitToUser(other, 'safety:alert', { incidentId: inc.id, orderId: order.id, message: 'Kecelakaan dilaporkan pada perjalanan ini. Tim Projek sedang menghubungi kamu.' });
  }
  // SOS is silent towards the other party on purpose (they may be the threat).
  notifyContacts(order, inc, kind === 'accident' ? ['customer', 'driver'] : [user.id === order?.driver_id ? 'driver' : 'customer']);
  return serializeIncident(incidentRow(inc.id));
}

/** After-the-fact report about a trip (harassment, reckless driving, lost item, ...). */
export function reportIncident(user, body = {}) {
  const order = partyOrder(user, int(body.orderId, 'Pesanan', { min: 1 }));
  const type = oneOf(body.type, 'Jenis laporan', REPORT_TYPES);
  if (type === 'passenger_problem' && user.id !== order.driver_id) throw bad('Jenis laporan tidak sesuai');
  const description = str(body.description, 'Kronologi', { min: 5, max: 1000 });
  if (db().prepare(`SELECT 1 FROM incidents WHERE order_id = ? AND reporter_id = ? AND type = ? AND status != 'resolved'`).get(order.id, user.id, type)) {
    throw conflict('Laporan serupa untuk pesanan ini sedang diproses');
  }
  const loc = lastKnownLocation(order);
  const inc = createIncident({ order, reporter: user, type, ...loc, description });
  if (body.blockOther) {
    const other = user.id === order.customer_id ? order.driver_id : order.customer_id;
    if (other) {
      blockPair(user.id, other, `Laporan #${inc.id}`);
      addNote(inc.id, null, 'Pelapor memilih untuk tidak dipertemukan lagi dengan pihak terlapor.');
    }
  }
  return serializeIncident(incidentRow(inc.id));
}

export function blockPair(a, b, reason) {
  db().prepare('INSERT OR IGNORE INTO user_blocks (a_id, b_id, reason) VALUES (?,?,?)').run(a, b, reason);
}

function isParty(user, inc) {
  if (!inc.order_id) return false;
  const o = getOrderRow(inc.order_id);
  return !!o && (o.customer_id === user.id || o.driver_id === user.id);
}

/** Reporters see their own reports; both parties see accidents/automatic alerts on their trip. */
function canSee(user, inc) {
  return inc.reporter_id === user.id || (SHARED.includes(inc.type) && isParty(user, inc));
}

export function listMyIncidents(user) {
  const rows = db().prepare(`SELECT i.* FROM incidents i LEFT JOIN orders o ON o.id = i.order_id
    WHERE i.reporter_id = ? OR ((o.customer_id = ? OR o.driver_id = ?) AND i.type IN (${SHARED.map(() => '?').join(',')}))
    ORDER BY i.id DESC LIMIT 50`).all(user.id, user.id, user.id, ...SHARED);
  return rows.map(serializeIncident);
}

function photosOf(incidentId) {
  return db().prepare('SELECT * FROM incident_photos WHERE incident_id = ? ORDER BY id').all(incidentId)
    .map((p) => ({ id: p.id, url: signedUrl(p.file), uploaderId: p.uploader_id, createdAt: p.created_at }));
}

export function incidentDetail(inc, { admin = false } = {}) {
  const out = { ...serializeIncident(inc), photos: photosOf(inc.id) };
  if (admin) {
    out.notes = db().prepare(`SELECT n.*, u.name AS author FROM incident_notes n LEFT JOIN users u ON u.id = n.author_id
      WHERE incident_id = ? ORDER BY n.id`).all(inc.id).map((n) => ({ id: n.id, body: n.body, author: n.author || 'Sistem', createdAt: n.created_at }));
  }
  return out;
}

export function getMyIncident(user, id) {
  const inc = incidentRow(id);
  if (!inc || !canSee(user, inc)) throw notFound('Laporan tidak ditemukan');
  return incidentDetail(inc);
}

export function updateMyIncident(user, id, body = {}) {
  const inc = incidentRow(id);
  if (!inc || !canSee(user, inc)) throw notFound('Laporan tidak ditemukan');
  if (inc.status === 'resolved') throw conflict('Laporan sudah selesai ditangani');
  const police = body.policeReportNo !== undefined ? str(body.policeReportNo, 'No. laporan polisi', { max: 60, optional: true }) : inc.police_report_no;
  const hospital = body.hospital !== undefined ? str(body.hospital, 'Rumah sakit', { max: 120, optional: true }) : inc.hospital;
  db().prepare(`UPDATE incidents SET police_report_no = ?, hospital = ?, updated_at = datetime('now') WHERE id = ?`).run(police, hospital, id);
  if (body.note) addNote(id, user.id, str(body.note, 'Catatan', { max: 1000 }));
  emitAdmins('incident:update', serializeIncident(incidentRow(id)));
  return incidentDetail(incidentRow(id));
}

export function addIncidentPhoto(user, id, image, { admin = false } = {}) {
  const inc = incidentRow(id);
  if (!inc || (!admin && !canSee(user, inc))) throw notFound('Laporan tidak ditemukan');
  const n = db().prepare('SELECT COUNT(*) n FROM incident_photos WHERE incident_id = ?').get(id).n;
  if (n >= 8) throw bad('Maksimal 8 foto per laporan');
  const file = saveImage(image);
  db().prepare('INSERT INTO incident_photos (incident_id, uploader_id, file) VALUES (?,?,?)').run(id, user.id, file);
  db().prepare(`UPDATE incidents SET updated_at = datetime('now') WHERE id = ?`).run(id);
  emitAdmins('incident:update', serializeIncident(incidentRow(id)));
  return incidentDetail(incidentRow(id), { admin });
}

/** Driver blocked from dispatch while an accident on one of their trips is unresolved. */
export function openAccidentForDriver(driverId) {
  const inc = db().prepare(`SELECT i.* FROM incidents i JOIN orders o ON o.id = i.order_id
    WHERE o.driver_id = ? AND o.status = 'incident' AND i.status != 'resolved' ORDER BY i.id DESC LIMIT 1`).get(driverId);
  return serializeIncident(inc);
}

// ---------------------------------------------------------------- live trip sharing

export function trackInfo(token) {
  if (!/^[a-f0-9]{32}$/.test(String(token))) throw notFound('Link tidak ditemukan');
  const o = db().prepare('SELECT * FROM orders WHERE share_token = ?').get(token);
  if (!o) throw notFound('Link tidak ditemukan');
  const live = ['searching', ...LIVE, 'incident'].includes(o.status);
  const c = userRow(o.customer_id);
  const out = { code: o.code, status: o.status, serviceName: SERVICES[o.service]?.name, live, passenger: c?.name.split(' ')[0] };
  if (!live) return out; // trip over: stop disclosing positions
  out.pickup = { name: o.pickup_name, lat: o.pickup_lat, lng: o.pickup_lng };
  out.destination = { name: o.dest_name, lat: o.dest_lat, lng: o.dest_lng };
  out.route = JSON.parse(o.meta || '{}').route || null;
  out.etaMin = o.eta_min;
  out.startedAt = o.started_at;
  if (o.driver_id) {
    const u = userRow(o.driver_id);
    const d = db().prepare('SELECT * FROM drivers WHERE user_id = ?').get(o.driver_id);
    out.driver = { name: u.name, vehicleName: d.vehicle_name, plate: d.plate, lat: d.lat, lng: d.lng, locationAt: d.location_at };
  }
  return out;
}

// ---------------------------------------------------------------- automatic check-ins

const checks = new Map(); // id -> check
const cooldown = new Map(); // `${orderId}:${kind}` -> ms
const tracks = new Map(); // orderId -> { last, savedAt, anchor }
let seq = 0;
let ticker = null;

const publicCheck = (c) => ({ id: c.id, orderId: c.orderId, orderCode: c.orderCode, kind: c.kind, message: c.message, expiresAt: c.expiresAt, timeoutMs: c.timeoutMs });

export function startCheck(order, kind, targets) {
  const key = `${order.id}:${kind}`;
  if (Date.now() - (cooldown.get(key) || 0) < S().cooldownMs) return null;
  for (const c of checks.values()) if (c.orderId === order.id && c.kind === kind) return null;
  cooldown.set(key, Date.now());
  const timeoutMs = kind === 'crash' ? S().crashCheckTimeoutMs : S().checkTimeoutMs;
  const c = { id: ++seq, orderId: order.id, orderCode: order.code, kind, message: CHECK_TEXT[kind], targets: new Set(targets.filter(Boolean)),
    answers: new Map(), timeoutMs, expiresAt: Date.now() + timeoutMs };
  c.timer = setTimeout(() => escalate(c.id), timeoutMs);
  checks.set(c.id, c);
  for (const uid of c.targets) emitToUser(uid, 'safety:check', publicCheck(c));
  emitAdmins('safety:check', publicCheck(c));
  return publicCheck(c);
}

export function pendingChecks(userId) {
  return [...checks.values()].filter((c) => c.targets.has(userId) && !c.answers.has(userId)).map(publicCheck);
}

function closeCheck(c) {
  clearTimeout(c.timer);
  checks.delete(c.id);
  for (const uid of c.targets) emitToUser(uid, 'safety:check_closed', { id: c.id });
}

export function answerCheck(user, id, answer) {
  const c = checks.get(id);
  if (!c || !c.targets.has(user.id)) throw notFound('Pengecekan sudah tidak berlaku');
  answer = oneOf(answer, 'Jawaban', ['safe', 'help', 'accident']);
  c.answers.set(user.id, answer);
  emitToUser(user.id, 'safety:check_closed', { id: c.id });
  if (answer === 'safe') {
    if (c.answers.size >= c.targets.size) closeCheck(c);
    return { ok: true };
  }
  closeCheck(c);
  const incident = triggerSos(user, { orderId: c.orderId, kind: answer === 'accident' ? 'accident' : 'sos', description: `Jawaban pengecekan otomatis: ${CHECK_TEXT[c.kind]}` });
  return { ok: true, incident };
}

function escalate(id) {
  const c = checks.get(id);
  if (!c) return;
  checks.delete(id);
  const silent = [...c.targets].filter((u) => !c.answers.has(u));
  for (const u of silent) emitToUser(u, 'safety:check_closed', { id: c.id });
  const order = getOrderRow(c.orderId);
  if (!silent.length || !order) return;
  if (order.status === 'completed' && c.kind !== 'crash') return; // trip ended fine in the meantime
  const names = silent.map((u) => userRow(u)?.name).join(', ');
  const inc = createIncident({ order, reporter: null, type: `auto_${c.kind}`, source: 'auto', ...lastKnownLocation(order),
    description: `${CHECK_TEXT[c.kind]} Tidak ada jawaban dari: ${names}.` });
  notifyContacts(order, inc, c.kind === 'crash' ? ['customer', 'driver'] : ['customer']);
}

/** Shortest distance (km) from p to a [[lat,lng],...] polyline, using a local flat projection. */
export function distanceToRouteKm(p, route) {
  const kx = 111.32 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110.57;
  const px = p.lng * kx, py = p.lat * ky;
  let best = Infinity;
  for (let i = 1; i < route.length; i++) {
    const ax = route[i - 1][1] * kx, ay = route[i - 1][0] * ky;
    const bx = route[i][1] * kx, by = route[i][0] * ky;
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}

/** Called for every driver GPS fix while they have a live order. */
export function onDriverLocation(order, lat, lng) {
  const cfg = S();
  const now = Date.now();
  let t = tracks.get(order.id);
  if (!t) tracks.set(order.id, (t = { last: null, savedAt: 0, anchor: null }));
  if (t.last && now - t.last.t < 200) return; // duplicate fix
  const here = { lat, lng };
  const speed = t.last ? haversineKm(t.last, here) / ((now - t.last.t) / 3600000) : null;
  const prev = t.last;
  t.last = { lat, lng, t: now, speed };
  if (now - t.savedAt >= cfg.trailIntervalMs) {
    db().prepare('INSERT INTO order_locations (order_id, lat, lng, speed_kmh, recorded_at) VALUES (?,?,?,?,?)')
      .run(order.id, lat, lng, speed == null ? null : Math.round(speed * 10) / 10, now);
    t.savedAt = now;
  }
  if (!t.anchor || order.status !== 'on_trip') { t.anchor = { lat, lng, t: now }; if (order.status !== 'on_trip') return; }

  const nearDest = haversineKm(here, { lat: order.dest_lat, lng: order.dest_lng }) < 0.15;
  // Sudden stop from speed (speeds above 160 km/h are GPS jumps, not driving).
  if (prev?.speed != null && prev.speed >= cfg.crashSpeedKmh && prev.speed <= 160 && speed != null && speed <= cfg.crashStopKmh && !nearDest) {
    startCheck(order, 'crash', [order.customer_id, order.driver_id]);
  }
  // Stationary for a long time.
  if (haversineKm(t.anchor, here) * 1000 > cfg.stopRadiusM) t.anchor = { lat, lng, t: now };
  else if (now - t.anchor.t >= cfg.stopMs && !nearDest) {
    startCheck(order, 'stop', [order.customer_id]);
    t.anchor = { lat, lng, t: now };
  }
  // Off the planned route.
  const route = JSON.parse(order.meta || '{}').route;
  if (Array.isArray(route) && route.length >= 2 && distanceToRouteKm(here, route) > cfg.deviationKm) {
    startCheck(order, 'deviation', [order.customer_id]);
  }
}

/** Periodic sweep: on-trip orders whose driver stopped sending GPS. */
export function safetyTick() {
  const now = Date.now();
  const onTrip = db().prepare(`SELECT * FROM orders WHERE status = 'on_trip'`).all();
  const live = new Set(onTrip.map((o) => o.id));
  for (const o of onTrip) {
    let t = tracks.get(o.id);
    if (!t) { tracks.set(o.id, { last: null, savedAt: 0, anchor: null, seenAt: now }); continue; }
    const seen = t.last?.t ?? t.seenAt ?? now;
    if (now - seen >= S().signalLostMs) startCheck(o, 'signal', [o.customer_id]);
  }
  for (const id of tracks.keys()) {
    if (live.has(id)) continue;
    const o = getOrderRow(id);
    if (!o || !LIVE.includes(o.status)) tracks.delete(id);
  }
}

export function startSafetyMonitor() {
  ticker = setInterval(safetyTick, S().tickMs);
  ticker.unref?.();
}

export function stopSafetyMonitor() {
  clearInterval(ticker);
  for (const c of checks.values()) clearTimeout(c.timer);
  checks.clear();
  cooldown.clear();
  tracks.clear();
}
