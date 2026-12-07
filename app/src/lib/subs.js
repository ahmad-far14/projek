import { rupiah } from './format.js';

export const DAY_SHORT = { 1: 'Sen', 2: 'Sel', 3: 'Rab', 4: 'Kam', 5: 'Jum', 6: 'Sab', 7: 'Min' };
export const TRIP_LABEL = {
  scheduled: 'Terjadwal', ongoing: 'Sedang berjalan', completed: 'Selesai', refunded: 'Batal, dana kembali',
  skipped: 'Dilewati, dana kembali', failed: 'Tidak berjalan, dana kembali', cancelled: 'Dihentikan, dana kembali',
};
export const TRIP_TAG = { scheduled: 'blue', ongoing: 'orange', completed: 'green' };

/** "Sen–Jum • 06.30, pulang 13.00" */
export function fmtSchedule(c) {
  const d = [...c.days].sort();
  const consecutive = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const days = d.length === 7 ? 'Setiap hari' : consecutive ? `${DAY_SHORT[d[0]]}–${DAY_SHORT[d[d.length - 1]]}` : d.map((x) => DAY_SHORT[x]).join(', ');
  const t = (x) => x.replace(':', '.');
  return `${days} • ${t(c.goTime)}${c.returnTime ? `, pulang ${t(c.returnTime)}` : ''}`;
}

export function planBenefit(p) {
  const disc = p.discountType === 'percent' ? `Diskon ${p.discountValue}%${p.maxDiscount ? ` s.d. ${rupiah(p.maxDiscount)}` : ''}` : `Potongan ${rupiah(p.discountValue)}`;
  return `${disc} per perjalanan${p.quota ? `, ${p.quota}× pakai` : ', tanpa batas'}`;
}
