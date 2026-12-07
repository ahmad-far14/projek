import { Router } from 'express';
import { ctx } from '../ctx.js';
import { requireRoot, hashPassword } from '../auth.js';
import { bad, conflict, int, notFound, phone, str } from '../errors.js';
import { SECTIONS, THEME_PRESETS, audit, resetSection, settings, updateSection } from '../settings.js';
import { SERVICES } from '../pricing.js';
import { emitToUser } from '../realtime.js';

const r = Router();
r.use(requireRoot());

r.get('/settings', (_req, res) => {
  res.json({
    settings: settings(),
    presets: THEME_PRESETS,
    services: Object.fromEntries(Object.entries(SERVICES).map(([k, s]) => [k, { name: s.name, label: s.label, kind: s.kind }])),
  });
});

r.patch('/settings/:section', (req, res) => {
  res.json({ settings: updateSection(req.params.section, req.body, req.user) });
});

r.delete('/settings/:section', (req, res) => {
  if (!SECTIONS.includes(req.params.section)) throw notFound();
  res.json({ settings: resetSection(req.params.section, req.user) });
});

// ---------- admin accounts ----------
const adminView = (u) => ({ id: u.id, name: u.name, phone: u.phone, isRoot: !!u.is_root, isActive: !!u.is_active, createdAt: u.created_at });

r.get('/admins', (_req, res) => {
  res.json(ctx.db.prepare(`SELECT * FROM users WHERE role = 'admin' ORDER BY is_root DESC, id`).all().map(adminView));
});

r.post('/admins', (req, res) => {
  const name = str(req.body.name, 'Nama', { min: 2, max: 60 });
  const ph = phone(req.body.phone);
  const password = str(req.body.password, 'Kata sandi', { min: 10, max: 100 });
  if (ctx.db.prepare('SELECT 1 FROM users WHERE phone = ?').get(ph)) throw conflict('Nomor HP sudah terdaftar');
  const isRoot = req.body.isRoot === true ? 1 : 0;
  const id = Number(ctx.db.prepare(`INSERT INTO users (name, phone, password_hash, role, is_root) VALUES (?,?,?, 'admin', ?)`)
    .run(name, ph, hashPassword(password), isRoot).lastInsertRowid);
  audit(req.user.id, 'admin.create', { id, name, phone: ph, isRoot: !!isRoot });
  res.status(201).json(adminView(ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
});

r.patch('/admins/:id', (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const u = ctx.db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'admin'`).get(id);
  if (!u) throw notFound('Admin tidak ditemukan');
  if (u.id === req.user.id) throw bad('Tidak bisa mengubah hak akses akun sendiri');
  const changes = {};
  const otherRoots = () => ctx.db.prepare('SELECT COUNT(*) n FROM users WHERE is_root = 1 AND is_active = 1 AND id != ?').get(u.id).n;
  if (req.body.isActive !== undefined) {
    if (!req.body.isActive && u.is_root && otherRoots() === 0) throw conflict('Harus ada minimal satu root aktif');
    ctx.db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(req.body.isActive ? 1 : 0, id);
    changes.isActive = !!req.body.isActive;
  }
  if (req.body.isRoot !== undefined) {
    if (!req.body.isRoot && u.is_root && otherRoots() === 0) throw conflict('Harus ada minimal satu root aktif');
    ctx.db.prepare('UPDATE users SET is_root = ? WHERE id = ?').run(req.body.isRoot ? 1 : 0, id);
    changes.isRoot = !!req.body.isRoot;
  }
  if (req.body.password !== undefined) {
    const pw = str(req.body.password, 'Kata sandi', { min: 10, max: 100 });
    ctx.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pw), id);
    changes.password = 'diganti';
  }
  audit(req.user.id, 'admin.update', { id, ...changes });
  if (changes.isActive === false || changes.isRoot === false) emitToUser(id, 'toast', { message: 'Hak akses akun kamu diubah oleh root' });
  res.json(adminView(ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
});

// ---------- audit log ----------
r.get('/audit', (req, res) => {
  const limit = int(req.query.limit ?? 200, 'limit', { min: 1, max: 500 });
  res.json(ctx.db.prepare(`SELECT a.*, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT ?`).all(limit)
    .map((a) => ({ id: a.id, user: a.name, action: a.action, detail: a.detail, createdAt: a.created_at })));
});

export default r;
