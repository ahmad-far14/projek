export const rupiah = (n) => (n < 0 ? '-' : '') + 'Rp' + Math.abs(Math.round(n || 0)).toLocaleString('id-ID');

export function fmtDate(s, withTime = true) {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
}
export function fmtTime(s) {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

export const ACTIVE = ['searching', 'accepted', 'arrived', 'on_trip', 'incident'];

const LABELS = {
  transport: { accepted: 'Driver menuju lokasi jemput', arrived: 'Driver sudah sampai di lokasi jemput', on_trip: 'Menuju tujuan' },
  merchant: { accepted: 'Driver menuju merchant', arrived: 'Driver di merchant, pesanan disiapkan', on_trip: 'Pesanan sedang diantar' },
  delivery: { accepted: 'Driver menuju lokasi ambil barang', arrived: 'Driver mengambil paket', on_trip: 'Paket sedang diantar' },
};
export function statusLabel(o) {
  const common = { searching: 'Mencari driver', completed: 'Selesai', cancelled: 'Dibatalkan', no_driver: 'Driver tidak ditemukan',
    incident: 'Dihentikan – insiden', stopped: 'Dihentikan driver' };
  return common[o.status] || LABELS[o.kind]?.[o.status] || o.status;
}

export const SERVICE_UI = {
  ride: { icon: '🛵', bg: '#E8F8EC', to: '/ride/ride' },
  car: { icon: '🚗', bg: '#E7F0FF', to: '/ride/car' },
  food: { icon: '🍴', bg: '#FFE9E9', to: '/food' },
  send: { icon: '📦', bg: '#FFF4DD', to: '/send/send' },
  mart: { icon: '🛒', bg: '#F1E9FF', to: '/mart' },
  box: { icon: '🚚', bg: '#E5F4FF', to: '/send/box' },
  pulsa: { icon: '📱', bg: '#FFE8F4', to: '/pulsa' },
  tagihan: { icon: '💡', bg: '#FFF8D6', to: '/tagihan' },
  tiket: { icon: '🎟️', bg: '#FFEDE5', to: '/tiket' },
};

export const TX_LABEL = { topup: 'Top Up', payment: 'Pembayaran', refund: 'Refund', earning: 'Pendapatan', commission: 'Komisi', transfer_in: 'Terima', transfer_out: 'Bayar', compensation: 'Kompensasi', subscription: 'Langganan', withdrawal: 'Tarik saldo' };
