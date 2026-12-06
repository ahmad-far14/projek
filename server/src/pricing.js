import { bad } from './errors.js';

/** Service catalogue. `kind` decides the order flow. */
export const SERVICES = {
  ride:    { name: 'ProjekRide', label: 'Ojek',           kind: 'transport', vehicle: 'bike', base: 5000,  perKm: 2500, min: 10000, speed: 25 },
  car:     { name: 'ProjekCar',  label: 'Mobil',          kind: 'transport', vehicle: 'car',  base: 10000, perKm: 4500, min: 25000, speed: 20 },
  food:    { name: 'ProjekFood', label: 'Makanan',        kind: 'merchant',  vehicle: 'bike', base: 5000,  perKm: 2000, min: 8000,  speed: 25 },
  send:    { name: 'ProjekSend', label: 'Kirim Barang',   kind: 'delivery',  vehicle: 'bike', base: 7000,  perKm: 2500, min: 12000, speed: 25 },
  mart:    { name: 'ProjekMart', label: 'Belanja',        kind: 'merchant',  vehicle: 'bike', base: 5000,  perKm: 2000, min: 8000,  speed: 25 },
  box:     { name: 'ProjekBox',  label: 'Instan (Mobil)', kind: 'delivery',  vehicle: 'car',  base: 15000, perKm: 5000, min: 30000, speed: 20 },
  pulsa:   { name: 'ProjekPulsa',   label: 'Pulsa & Data',       kind: 'digital' },
  tagihan: { name: 'ProjekTagihan', label: 'Listrik, Air, dll',  kind: 'digital' },
  tiket:   { name: 'ProjekTiket',   label: 'Event & Hiburan',    kind: 'digital' },
};

export function getService(key) {
  const s = SERVICES[key];
  if (!s) throw bad('Layanan tidak dikenal');
  return s;
}

const R = 6371;
const rad = (d) => (d * Math.PI) / 180;
export function haversineKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Road distance approximation (straight line * 1.3 detour factor). */
export function roadKm(a, b) {
  return Math.max(0.5, Math.round(haversineKm(a, b) * 1.3 * 10) / 10);
}

const roundUp = (n, step = 500) => Math.ceil(n / step) * step;

export function computeFare(serviceKey, km) {
  const s = getService(serviceKey);
  if (s.kind === 'digital') return { fare: 0, eta: 0 };
  const fare = roundUp(Math.max(s.min, s.base + s.perKm * km));
  const eta = Math.ceil((km / s.speed) * 60) + 3;
  return { fare, eta };
}

/** Validate a promo for a service/subtotal and compute the discount. */
export function evaluatePromo(promo, serviceKey, subtotal) {
  if (!promo || !promo.active) throw bad('Kode promo tidak ditemukan atau sudah tidak aktif');
  if (promo.quota !== null && promo.quota !== undefined && promo.used >= promo.quota) throw bad('Kuota promo sudah habis');
  if (promo.service && promo.service !== serviceKey) throw bad(`Promo ini hanya untuk ${getService(promo.service).name}`);
  if (subtotal < promo.min_spend) throw bad(`Minimal transaksi Rp${promo.min_spend.toLocaleString('id-ID')} untuk promo ini`);
  let discount = promo.type === 'flat' ? promo.value : Math.floor((subtotal * promo.value) / 100);
  if (promo.max_discount) discount = Math.min(discount, promo.max_discount);
  return Math.max(0, Math.min(discount, subtotal));
}
