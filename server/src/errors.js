export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const bad = (msg) => new HttpError(400, msg);
export const notFound = (msg = 'Data tidak ditemukan') => new HttpError(404, msg);
export const forbidden = (msg = 'Akses ditolak') => new HttpError(403, msg);
export const conflict = (msg) => new HttpError(409, msg);

// ---- tiny input validators (throw 400 on invalid input) ----
export function str(v, name, { min = 1, max = 200, optional = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw bad(`${name} wajib diisi`);
  }
  if (typeof v !== 'string') throw bad(`${name} tidak valid`);
  const s = v.trim();
  if (s.length < min) throw bad(`${name} minimal ${min} karakter`);
  if (s.length > max) throw bad(`${name} maksimal ${max} karakter`);
  return s;
}

export function int(v, name, { min = -Infinity, max = Infinity, optional = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw bad(`${name} wajib diisi`);
  }
  const n = Number(v);
  if (!Number.isInteger(n)) throw bad(`${name} harus bilangan bulat`);
  if (n < min || n > max) throw bad(`${name} harus antara ${min} dan ${max}`);
  return n;
}

export function oneOf(v, name, list) {
  if (!list.includes(v)) throw bad(`${name} tidak valid`);
  return v;
}

export function phone(v, name = 'Nomor HP') {
  const s = str(v, name, { max: 20 }).replace(/[\s-]/g, '');
  let digits = s.replace(/^\+/, '');
  if (!/^\d+$/.test(digits)) throw bad(`${name} hanya boleh angka`);
  if (digits.startsWith('62')) digits = '0' + digits.slice(2);
  if (!/^08\d{8,11}$/.test(digits)) throw bad(`${name} harus format 08xxxxxxxxxx`);
  return digits;
}

export function point(p, name) {
  if (!p || typeof p !== 'object') throw bad(`${name} wajib diisi`);
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw bad(`${name}: latitude tidak valid`);
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw bad(`${name}: longitude tidak valid`);
  return {
    lat,
    lng,
    name: str(p.name ?? 'Titik di peta', `${name} (nama)`, { max: 120 }),
    address: str(p.address ?? '', `${name} (alamat)`, { max: 250, optional: true }) || '',
  };
}
