/**
 * Private image storage (incident photos, driver documents). Files live outside the static
 * web root and are only reachable through short-lived HMAC-signed URLs.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ctx } from './ctx.js';
import { bad, notFound, forbidden } from './errors.js';

const MAX_BYTES = 3 * 1024 * 1024;
const NAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

export function sniff(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** Store a base64 data-URL image. The type is taken from the file's bytes, never from the client. */
export function saveImage(dataUrl) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) throw bad('Foto harus berupa gambar JPG, PNG, atau WebP');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 100) throw bad('Foto tidak valid');
  if (buf.length > MAX_BYTES) throw bad('Ukuran foto maksimal 3 MB');
  const ext = sniff(buf);
  if (!ext) throw bad('Foto harus berupa gambar JPG, PNG, atau WebP');
  fs.mkdirSync(ctx.config.uploadDir, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(ctx.config.uploadDir, name), buf, { flag: 'wx' });
  return name;
}

const sign = (name, exp) => crypto.createHmac('sha256', ctx.config.jwtSecret).update(`file:${name}:${exp}`).digest('base64url');

export function signedUrl(name, ttlSec = 3600) {
  if (!name) return null;
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  return `/api/files/${name}?exp=${exp}&sig=${sign(name, exp)}`;
}

/** Express handler for GET /api/files/:name */
export function serveFile(req, res) {
  const name = String(req.params.name);
  if (!NAME_RE.test(name)) throw notFound();
  const exp = Number(req.query.exp);
  const sig = Buffer.from(String(req.query.sig || ''));
  const want = Buffer.from(sign(name, exp));
  if (!Number.isInteger(exp) || exp < Date.now() / 1000 || sig.length !== want.length || !crypto.timingSafeEqual(sig, want)) throw forbidden('Link file sudah kedaluwarsa');
  const file = path.join(ctx.config.uploadDir, name);
  if (!fs.existsSync(file)) throw notFound();
  res.set('Cache-Control', 'private, max-age=600');
  res.sendFile(file);
}
