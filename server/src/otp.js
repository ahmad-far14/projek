import crypto from 'node:crypto';
import { ctx } from './ctx.js';
import { HttpError, bad } from './errors.js';
import { sendMessage } from './sms.js';

const TTL_MS = 5 * 60_000;
const RESEND_MS = 60_000;
const MAX_ATTEMPTS = 5;
const hash = (code) => crypto.createHash('sha256').update(`${ctx.config.jwtSecret}:${code}`).digest('hex');

export async function requestOtp(phone, purpose) {
  const now = Date.now();
  const last = ctx.db.prepare('SELECT created_at FROM otps WHERE phone = ? AND purpose = ? ORDER BY id DESC LIMIT 1').get(phone, purpose);
  if (last && now - last.created_at < RESEND_MS) {
    throw new HttpError(429, `Tunggu ${Math.ceil((RESEND_MS - (now - last.created_at)) / 1000)} detik sebelum meminta kode baru`);
  }
  const hourly = ctx.db.prepare('SELECT COUNT(*) n FROM otps WHERE phone = ? AND created_at > ?').get(phone, now - 3600_000).n;
  if (hourly >= 5) throw new HttpError(429, 'Terlalu banyak permintaan kode. Coba lagi 1 jam lagi.');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  ctx.db.prepare('UPDATE otps SET used = 1 WHERE phone = ? AND purpose = ? AND used = 0').run(phone, purpose);
  ctx.db.prepare('INSERT INTO otps (phone, purpose, code_hash, expires_at, created_at) VALUES (?,?,?,?,?)').run(phone, purpose, hash(code), now + TTL_MS, now);
  try {
    await sendMessage(phone, `Kode verifikasi Projek kamu: ${code}. Berlaku 5 menit. JANGAN berikan kode ini ke siapa pun.`);
  } catch (e) {
    console.error('[otp] gagal kirim:', e.message);
    throw new HttpError(502, 'Gagal mengirim kode verifikasi. Coba lagi.');
  }
  return { expiresIn: TTL_MS / 1000, ...(ctx.config.exposeOtp ? { devCode: code } : {}) };
}

/** Throws if the code is wrong/expired; marks it used on success. Call inside the same request that consumes it. */
export function verifyOtp(phone, purpose, code) {
  if (!code || !/^\d{6}$/.test(String(code))) throw bad('Kode OTP harus 6 digit');
  const row = ctx.db.prepare('SELECT * FROM otps WHERE phone = ? AND purpose = ? AND used = 0 ORDER BY id DESC LIMIT 1').get(phone, purpose);
  if (!row || row.expires_at < Date.now()) throw bad('Kode OTP kedaluwarsa. Minta kode baru.');
  if (row.attempts >= MAX_ATTEMPTS) throw bad('Terlalu banyak percobaan. Minta kode baru.');
  const ok = crypto.timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(hash(String(code)), 'hex'));
  if (!ok) {
    ctx.db.prepare('UPDATE otps SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    throw bad('Kode OTP salah');
  }
  ctx.db.prepare('UPDATE otps SET used = 1 WHERE id = ?').run(row.id);
}
