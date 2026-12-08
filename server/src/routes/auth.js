import { Router } from 'express';
import { ctx } from '../ctx.js';
import { tx } from '../db.js';
import { hashPassword, verifyPassword, signToken, publicUser, requireAuth, checkLoginRate } from '../auth.js';
import { bad, conflict, notFound, phone, str, oneOf } from '../errors.js';
import { requestOtp, verifyOtp } from '../otp.js';
import { DEMO } from '../seed.js';

const r = Router();

const registered = (ph) => !!ctx.db.prepare('SELECT 1 FROM users WHERE phone = ?').get(ph);

// Step 1 of register / reset password: send a 6-digit code to the phone.
r.post('/otp', async (req, res) => {
  const ph = phone(req.body.phone);
  const purpose = oneOf(req.body.purpose, 'Tujuan', ['register', 'reset']);
  if (purpose === 'register' && registered(ph)) throw conflict('Nomor HP sudah terdaftar. Silakan masuk.');
  if (purpose === 'reset' && !registered(ph)) throw notFound('Nomor HP belum terdaftar');
  res.json({ ok: true, ...(await requestOtp(ph, purpose)) });
});

r.post('/reset-password', (req, res) => {
  const ph = phone(req.body.phone);
  const password = str(req.body.newPassword, 'Kata sandi baru', { min: 6, max: 100 });
  const user = ctx.db.prepare('SELECT * FROM users WHERE phone = ?').get(ph);
  if (!user) throw notFound('Nomor HP belum terdaftar');
  verifyOtp(ph, 'reset', req.body.otp);
  ctx.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), user.id);
  res.json({ ok: true });
});

function createUser({ name, phone: ph, password, role }) {
  if (ctx.db.prepare('SELECT 1 FROM users WHERE phone = ?').get(ph)) throw conflict('Nomor HP sudah terdaftar');
  const res = ctx.db.prepare('INSERT INTO users (name, phone, password_hash, role) VALUES (?,?,?,?)').run(name, ph, hashPassword(password), role);
  return Number(res.lastInsertRowid);
}

r.post('/register', (req, res) => {
  const name = str(req.body.name, 'Nama', { min: 2, max: 60 });
  const ph = phone(req.body.phone);
  const password = str(req.body.password, 'Kata sandi', { min: 6, max: 100 });
  if (registered(ph)) throw conflict('Nomor HP sudah terdaftar');
  verifyOtp(ph, 'register', req.body.otp);
  const id = createUser({ name, phone: ph, password, role: 'customer' });
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

r.post('/register-driver', (req, res) => {
  const name = str(req.body.name, 'Nama', { min: 2, max: 60 });
  const ph = phone(req.body.phone);
  const password = str(req.body.password, 'Kata sandi', { min: 6, max: 100 });
  const vehicleType = oneOf(req.body.vehicleType, 'Jenis kendaraan', ['bike', 'car']);
  const vehicleName = str(req.body.vehicleName, 'Nama kendaraan', { min: 2, max: 60 });
  const plate = str(req.body.plate, 'Plat nomor', { min: 3, max: 15 }).toUpperCase();
  if (registered(ph)) throw conflict('Nomor HP sudah terdaftar');
  verifyOtp(ph, 'register', req.body.otp);
  const id = tx(ctx.db, () => {
    const uid = createUser({ name, phone: ph, password, role: 'driver' });
    ctx.db.prepare('INSERT INTO drivers (user_id, vehicle_type, vehicle_name, plate) VALUES (?,?,?,?)').run(uid, vehicleType, vehicleName, plate);
    return uid;
  });
  const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

r.post('/login', (req, res) => {
  const ph = phone(req.body.phone);
  const password = str(req.body.password, 'Kata sandi', { max: 100 });
  const limiter = checkLoginRate(`${req.ip}|${ph}`);
  const user = ctx.db.prepare('SELECT * FROM users WHERE phone = ?').get(ph);
  if (!user || !verifyPassword(password, user.password_hash)) {
    limiter.fail();
    throw bad('Nomor HP atau kata sandi salah');
  }
  if (!user.is_active) throw bad('Akun dinonaktifkan');
  if (req.body.role && req.body.role !== user.role) throw bad(`Akun ini bukan akun ${req.body.role === 'driver' ? 'driver' : req.body.role}`);
  limiter.ok();
  res.json({ token: signToken(user), user: publicUser(user) });
});

// Demo mode: one-tap login as a seeded demo account. Disabled (404) unless config.demoLogin.
const DEMO_ACCOUNTS = [
  ['customer', 'Pelanggan', 'Rizky – pesan ojek, makanan, kirim barang', DEMO.customer],
  ['driverBike', 'Driver Motor', 'Budi – terima order ojek', DEMO.driverBike],
  ['driverCar', 'Driver Mobil', 'Agus – terima order mobil', DEMO.driverCar],
  ['admin', 'Admin', 'Kelola order, driver, pencairan', DEMO.admin],
  ['root', 'Root (Pemilik)', 'Tema, tarif, pengaturan platform', DEMO.root],
];
const demoOn = () => { if (!ctx.config.demoLogin) throw notFound('Mode demo tidak aktif'); };

r.get('/demo', (_req, res) => {
  demoOn();
  const roleOf = ctx.db.prepare('SELECT role FROM users WHERE phone = ? AND is_active = 1');
  const accounts = DEMO_ACCOUNTS.map(([key, label, desc, ph]) => ({ key, label, desc, role: roleOf.get(ph)?.role }))
    .filter((a) => a.role);
  res.json({ accounts });
});

r.post('/demo-login', (req, res) => {
  demoOn();
  const key = oneOf(req.body.as, 'Akun', DEMO_ACCOUNTS.map((a) => a[0]));
  const ph = DEMO_ACCOUNTS.find((a) => a[0] === key)[3];
  const user = ctx.db.prepare('SELECT * FROM users WHERE phone = ? AND is_active = 1').get(ph);
  if (!user) throw notFound('Akun demo tidak ditemukan');
  res.json({ token: signToken(user), user: publicUser(user) });
});

r.get('/me', requireAuth(), (req, res) => res.json({ user: publicUser(req.user) }));

r.patch('/me', requireAuth(), (req, res) => {
  const name = str(req.body.name, 'Nama', { min: 2, max: 60 });
  const email = str(req.body.email, 'Email', { max: 100, optional: true });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Format email tidak valid');
  ctx.db.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?').run(name, email, req.user.id);
  if (req.body.emergencyPhone !== undefined) {
    // Emergency contact: alerted by SMS/WhatsApp when the user presses SOS or is in an accident.
    const ePhone = req.body.emergencyPhone ? phone(req.body.emergencyPhone, 'No. HP kontak darurat') : null;
    if (ePhone && ePhone === req.user.phone) throw bad('Kontak darurat harus nomor orang lain');
    const eName = ePhone ? str(req.body.emergencyName, 'Nama kontak darurat', { min: 2, max: 60 }) : null;
    ctx.db.prepare('UPDATE users SET emergency_name = ?, emergency_phone = ? WHERE id = ?').run(eName, ePhone, req.user.id);
  }
  res.json({ user: publicUser(ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

r.post('/change-password', requireAuth(), (req, res) => {
  const oldPw = str(req.body.oldPassword, 'Kata sandi lama', { max: 100 });
  const newPw = str(req.body.newPassword, 'Kata sandi baru', { min: 6, max: 100 });
  if (!verifyPassword(oldPw, req.user.password_hash)) throw bad('Kata sandi lama salah');
  ctx.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPw), req.user.id);
  res.json({ ok: true });
});

export default r;
