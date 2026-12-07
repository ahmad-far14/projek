import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ctx } from './ctx.js';
import { HttpError } from './errors.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64);
  const known = Buffer.from(hash, 'hex');
  return known.length === test.length && crypto.timingSafeEqual(known, test);
}

export function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, ctx.config.jwtSecret, { expiresIn: '30d' });
}

export function userFromToken(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, ctx.config.jwtSecret);
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
    if (!user || !user.is_active) return null;
    return user;
  } catch {
    return null;
  }
}

export function publicUser(u) {
  if (!u) return null;
  const out = { id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role, balance: u.balance,
    emergencyContact: u.emergency_phone ? { name: u.emergency_name, phone: u.emergency_phone } : null };
  if (u.role === 'admin') out.isRoot = !!u.is_root;
  if (u.role === 'driver') {
    const d = ctx.db.prepare('SELECT * FROM drivers WHERE user_id = ?').get(u.id);
    if (d) out.driver = publicDriver(d);
  }
  return out;
}

export function publicDriver(d) {
  return {
    vehicleType: d.vehicle_type,
    vehicleName: d.vehicle_name,
    plate: d.plate,
    approved: !!d.approved,
    status: d.status,
    lat: d.lat,
    lng: d.lng,
    rating: d.rating_count ? Math.round((d.rating_sum / d.rating_count) * 10) / 10 : 5,
    ratingCount: d.rating_count,
    trips: d.trips,
  };
}

/** Express middleware: require a valid bearer token, optionally restricted to roles. */
export function requireAuth(...roles) {
  return (req, _res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const user = userFromToken(token);
    if (!user) return next(new HttpError(401, 'Sesi berakhir, silakan masuk lagi'));
    if (roles.length && !roles.includes(user.role)) return next(new HttpError(403, 'Akses ditolak'));
    req.user = user;
    next();
  };
}

/** Root = the platform owner: an admin with `is_root`, who also manages settings, theme and admins. */
export function requireRoot() {
  const auth = requireAuth('admin');
  return (req, res, next) => auth(req, res, (err) => {
    if (err) return next(err);
    if (!req.user.is_root) return next(new HttpError(403, 'Hanya root yang boleh mengakses menu ini'));
    next();
  });
}

// Simple in-memory brute-force limiter for login.
const attempts = new Map();
export function checkLoginRate(key) {
  const now = Date.now();
  const a = attempts.get(key);
  if (a && a.until > now) throw new HttpError(429, 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.');
  return {
    fail() {
      const cur = attempts.get(key);
      const count = cur && cur.first > now - 5 * 60_000 ? cur.count + 1 : 1;
      attempts.set(key, { count, first: cur && count > 1 ? cur.first : now, until: count >= 5 ? now + 5 * 60_000 : 0 });
    },
    ok() { attempts.delete(key); },
  };
}
