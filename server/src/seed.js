import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hashPassword } from './auth.js';
import { tx } from './db.js';

// Demo accounts (development only). All share the password DEMO_PASSWORD.
export const DEMO_PASSWORD = 'projek123';
export const DEMO = {
  root: '081100000009', // platform owner: settings, theme, admins
  admin: '081100000000',
  customer: '081234567890',
  driverBike: '081300000001', // Budi Santoso – motor, for manual testing in the driver app
  driverCar: '081300000002',  // Agus Pratama – mobil, for manual testing in the driver app
};
// Simulated "bot" drivers that auto-accept and drive (see simulator.js).
export const BOT_PHONES = ['081390000001', '081390000002', '081390000003', '081390000004'];

const PLACES = [
  ['Jl. Melati Raya No. 10', 'Jl. Melati Raya No. 10, Menteng, Jakarta Pusat', -6.2010, 106.8440],
  ['RSU Esnawan Antariksa', 'Jl. Merpati No. 2, Halim Perdanakusuma, Jakarta Timur', -6.2560, 106.8790],
  ['Monas', 'Gambir, Jakarta Pusat', -6.1754, 106.8272],
  ['Grand Indonesia', 'Jl. M.H. Thamrin No. 1, Jakarta Pusat', -6.1951, 106.8217],
  ['Stasiun Gambir', 'Jl. Medan Merdeka Timur, Jakarta Pusat', -6.1767, 106.8306],
  ['Senayan City', 'Jl. Asia Afrika Lot 19, Jakarta Pusat', -6.2272, 106.7975],
  ['Kota Tua', 'Taman Fatahillah, Jakarta Barat', -6.1352, 106.8133],
  ['Blok M Plaza', 'Jl. Bulungan No. 76, Jakarta Selatan', -6.2441, 106.7983],
  ['Stasiun Manggarai', 'Manggarai, Tebet, Jakarta Selatan', -6.2100, 106.8500],
  ['Kuningan City', 'Jl. Prof. DR. Satrio, Jakarta Selatan', -6.2240, 106.8290],
  ['Pasar Senen', 'Jl. Pasar Senen, Jakarta Pusat', -6.1745, 106.8443],
  ['Kantor Sudirman', 'Jl. Jend. Sudirman Kav. 52, Jakarta Selatan', -6.2250, 106.8090],
  ['Ancol', 'Pantai Ancol, Jakarta Utara', -6.1225, 106.8330],
  ['Universitas Indonesia Salemba', 'Jl. Salemba Raya No. 4, Jakarta Pusat', -6.1965, 106.8505],
  ['Taman Mini Indonesia Indah', 'Jakarta Timur', -6.3025, 106.8952],
];

const MERCHANTS = [
  ['Ayam Geprek Mantap', 'food', 'ayam, geprek, pedas, makan siang', 'Jl. Cikini Raya No. 21', -6.1930, 106.8410, '🍗', 4.7, [
    ['Ayam Geprek Original', 'Nasi + ayam geprek sambal bawang', 18000, '🍗'],
    ['Ayam Geprek Keju', 'Topping keju mozzarella leleh', 25000, '🧀'],
    ['Paket Geprek + Es Teh', 'Hemat untuk makan siang', 23000, '🍱'],
    ['Es Teh Manis', 'Segar', 5000, '🧋'],
  ]],
  ['Kopi Kenangan Senja', 'food', 'kopi, minuman, favorit', 'Jl. Sabang No. 8', -6.1860, 106.8290, '☕', 4.8, [
    ['Es Kopi Susu Gula Aren', 'Signature', 22000, '☕'],
    ['Americano', 'Hot / Ice', 18000, '☕'],
    ['Matcha Latte', 'Matcha premium', 26000, '🍵'],
    ['Croissant Butter', 'Fresh baked', 20000, '🥐'],
  ]],
  ['Nasi Padang Sederhana', 'food', 'padang, rendang, makan siang', 'Jl. Kramat Raya No. 99', -6.1880, 106.8480, '🍛', 4.6, [
    ['Nasi Rendang', 'Rendang daging sapi', 28000, '🍛'],
    ['Nasi Ayam Pop', 'Ayam pop khas Padang', 25000, '🍗'],
    ['Nasi Gulai Tunjang', 'Gulai kikil', 27000, '🍲'],
    ['Es Jeruk', 'Jeruk peras', 8000, '🍊'],
  ]],
  ['Bakmi Jawa Pak Karso', 'food', 'bakmi, mie, malam', 'Jl. Tebet Raya No. 12', -6.2260, 106.8530, '🍜', 4.5, [
    ['Bakmi Godog', 'Mie rebus kuah kental', 24000, '🍜'],
    ['Bakmi Goreng', 'Mie goreng arang', 24000, '🍝'],
    ['Nasi Goreng Jawa', 'Nasi goreng arang', 23000, '🍚'],
  ]],
  ['Martabak Bangka 88', 'food', 'martabak, manis, promo', 'Jl. Pramuka No. 45', -6.1990, 106.8640, '🥞', 4.6, [
    ['Martabak Coklat Keju', 'Manis, tebal', 45000, '🥞'],
    ['Martabak Telor Spesial', '3 telur bebek', 50000, '🍳'],
  ]],
  ['Toko Sembako Berkah', 'mart', 'sembako, beras, minyak', 'Jl. Matraman Raya No. 30', -6.2030, 106.8590, '🛒', 4.7, [
    ['Beras Premium 5kg', 'Pulen', 75000, '🌾'],
    ['Minyak Goreng 2L', 'Kemasan pouch', 38000, '🛢️'],
    ['Telur Ayam 1kg', '± 16 butir', 29000, '🥚'],
    ['Gula Pasir 1kg', '', 18000, '🧂'],
  ]],
  ['Mini Market 24 Jam', 'mart', 'minuman, snack, kebutuhan', 'Jl. Menteng Raya No. 5', -6.1880, 106.8350, '🏪', 4.5, [
    ['Air Mineral 600ml', '', 4000, '💧'],
    ['Susu UHT 1L', '', 19000, '🥛'],
    ['Roti Tawar', '', 16000, '🍞'],
    ['Mie Instan (5 pcs)', '', 15000, '🍜'],
    ['Sabun Mandi', '', 9000, '🧼'],
  ]],
  ['Apotek Sehat', 'mart', 'obat, vitamin, kesehatan', 'Jl. Salemba Raya No. 20', -6.1950, 106.8520, '💊', 4.8, [
    ['Paracetamol 500mg', '1 strip', 8000, '💊'],
    ['Vitamin C 1000mg', '10 tablet', 35000, '🍊'],
    ['Masker Medis (50)', '', 30000, '😷'],
  ]],
];

const PROMOS = [
  ['HEMAT2RB', 'Potongan Rp2.000 ProjekRide', 'Diskon langsung untuk perjalanan ojek', 'flat', 2000, null, 0, 'ride', null],
  ['FOOD50', 'Diskon s.d. 50% ProjekFood', 'Maks. Rp25.000, min. belanja Rp40.000', 'percent', 50, 25000, 40000, 'food', 1000],
  ['CARHEMAT', 'Diskon 20% ProjekCar', 'Maks. Rp15.000', 'percent', 20, 15000, 0, 'car', null],
  ['KIRIMAJA', 'Potongan Rp5.000 ProjekSend', 'Min. ongkir Rp15.000', 'flat', 5000, null, 15000, 'send', null],
  ['BELANJA10', 'Diskon 10% ProjekMart', 'Maks. Rp10.000', 'percent', 10, 10000, 30000, 'mart', null],
];

const DRIVERS = [
  // phone, name, vehicle_type, vehicle_name, plate, lat, lng, status
  [DEMO.driverBike, 'Budi Santoso', 'bike', 'Yamaha NMAX', 'B 4321 PJK', -6.1990, 106.8420, 'offline', 1256, 4.9],
  [DEMO.driverCar, 'Agus Pratama', 'car', 'Toyota Avanza', 'B 1890 PJK', -6.2040, 106.8380, 'offline', 640, 4.8],
  [BOT_PHONES[0], 'Dedi Kurniawan (Simulasi)', 'bike', 'Honda Vario', 'B 3412 SIM', -6.2150, 106.8550, 'online', 830, 4.8],
  [BOT_PHONES[1], 'Rahmat Hidayat (Simulasi)', 'bike', 'Honda Beat', 'B 5521 SIM', -6.1850, 106.8250, 'online', 412, 4.7],
  [BOT_PHONES[2], 'Slamet Riyadi (Simulasi)', 'car', 'Daihatsu Xenia', 'B 2210 SIM', -6.2200, 106.8300, 'online', 920, 4.9],
  [BOT_PHONES[3], 'Hendra Wijaya (Simulasi)', 'car', 'Honda Mobilio', 'B 7788 SIM', -6.1800, 106.8500, 'online', 301, 4.6],
];

export function seed(db) {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return false;
  const pw = hashPassword(DEMO_PASSWORD);
  tx(db, () => {
    const addUser = db.prepare('INSERT INTO users (name, phone, password_hash, role, balance) VALUES (?,?,?,?,?)');
    addUser.run('Admin Projek', DEMO.admin, pw, 'admin', 0);
    const c = addUser.run('Rizky', DEMO.customer, pw, 'customer', 250000);
    db.prepare(`INSERT INTO transactions (user_id, type, amount, balance_after, description) VALUES (?, 'topup', 250000, 250000, 'Saldo awal')`).run(c.lastInsertRowid);
    for (const [ph, name, type, vname, plate, lat, lng, status, cnt, avg] of DRIVERS) {
      const u = addUser.run(name, ph, pw, 'driver', 100000);
      db.prepare(`INSERT INTO drivers (user_id, vehicle_type, vehicle_name, plate, approved, status, lat, lng, rating_sum, rating_count, trips)
        VALUES (?,?,?,?,1,?,?,?,?,?,?)`).run(u.lastInsertRowid, type, vname, plate, status, lat, lng, Math.round(cnt * avg), cnt, cnt);
    }
    const addPlace = db.prepare('INSERT INTO places (name, address, lat, lng) VALUES (?,?,?,?)');
    for (const p of PLACES) addPlace.run(...p);
    const addM = db.prepare('INSERT INTO merchants (name, category, tags, address, lat, lng, image, rating) VALUES (?,?,?,?,?,?,?,?)');
    const addP = db.prepare('INSERT INTO products (merchant_id, name, description, price, image) VALUES (?,?,?,?,?)');
    for (const [name, cat, tags, addr, lat, lng, img, rating, products] of MERCHANTS) {
      const m = addM.run(name, cat, tags, addr, lat, lng, img, rating);
      for (const p of products) addP.run(m.lastInsertRowid, ...p);
    }
    const addPromo = db.prepare('INSERT INTO promos (code, title, description, type, value, max_discount, min_spend, service, quota) VALUES (?,?,?,?,?,?,?,?,?)');
    for (const p of PROMOS) addPromo.run(...p);
  });
  return true;
}

/** Dev only: make sure a demo root account exists (also for databases seeded before root existed). */
export function ensureDemoRoot(db) {
  if (db.prepare('SELECT 1 FROM users WHERE is_root = 1').get()) return;
  const existing = db.prepare('SELECT id FROM users WHERE phone = ?').get(DEMO.root);
  if (existing) db.prepare(`UPDATE users SET role = 'admin', is_root = 1 WHERE id = ?`).run(existing.id);
  else db.prepare(`INSERT INTO users (name, phone, password_hash, role, is_root) VALUES ('Root Projek', ?, ?, 'admin', 1)`).run(DEMO.root, hashPassword(DEMO_PASSWORD));
}

// `node src/seed.js --reset` deletes the dev database so it is re-seeded on next start.
if (import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes('--reset')) {
  const { loadConfig } = await import('./config.js');
  const { dbFile } = loadConfig();
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) if (fs.existsSync(f)) fs.rmSync(f);
  console.log('Database dihapus. Jalankan server untuk seed ulang:', dbFile);
}
