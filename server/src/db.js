import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('customer','driver','admin')),
  balance INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS drivers (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('bike','car')),
  vehicle_name TEXT NOT NULL,
  plate TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('offline','online','busy')),
  lat REAL, lng REAL,
  location_at TEXT,
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  trips INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS places (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS merchants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('food','mart')),
  tags TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL,
  image TEXT NOT NULL DEFAULT '🍽️',
  rating REAL NOT NULL DEFAULT 4.5,
  is_open INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id INTEGER NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL CHECK (price > 0),
  image TEXT NOT NULL DEFAULT '🍱',
  is_available INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS promos (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('flat','percent')),
  value INTEGER NOT NULL,
  max_discount INTEGER,
  min_spend INTEGER NOT NULL DEFAULT 0,
  service TEXT,
  quota INTEGER,
  used INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  service TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES users(id),
  driver_id INTEGER REFERENCES users(id),
  merchant_id INTEGER REFERENCES merchants(id),
  status TEXT NOT NULL,
  pickup_name TEXT, pickup_address TEXT, pickup_lat REAL, pickup_lng REAL,
  dest_name TEXT, dest_address TEXT, dest_lat REAL, dest_lng REAL,
  distance_km REAL NOT NULL DEFAULT 0,
  eta_min INTEGER NOT NULL DEFAULT 0,
  fare INTEGER NOT NULL DEFAULT 0,
  items_total INTEGER NOT NULL DEFAULT 0,
  app_fee INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  driver_earning INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('wallet','cash')),
  promo_code TEXT,
  notes TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  rating INTEGER, review TEXT,
  cancel_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  accepted_at TEXT, arrived_at TEXT, started_at TEXT, completed_at TEXT, cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_driver ON orders(driver_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER,
  name TEXT NOT NULL,
  price INTEGER NOT NULL,
  qty INTEGER NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  description TEXT NOT NULL,
  ref TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id, id);

CREATE TABLE IF NOT EXISTS otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otps_phone ON otps(phone, purpose, id);

CREATE TABLE IF NOT EXISTS topups (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed')),
  provider TEXT NOT NULL,
  redirect_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_topups_user ON topups(user_id, created_at);

CREATE TABLE IF NOT EXISTS order_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  speed_kmh REAL,
  recorded_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_loc ON order_locations(order_id, id);

CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id),
  reporter_id INTEGER REFERENCES users(id),
  reporter_role TEXT,
  type TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','auto')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','handling','claim','resolved')),
  lat REAL,
  lng REAL,
  description TEXT,
  police_report_no TEXT,
  hospital TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status, id);
CREATE INDEX IF NOT EXISTS idx_incidents_order ON incidents(order_id);

CREATE TABLE IF NOT EXISTS incident_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id INTEGER NOT NULL REFERENCES incidents(id),
  author_id INTEGER REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS incident_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id INTEGER NOT NULL REFERENCES incidents(id),
  uploader_id INTEGER REFERENCES users(id),
  file TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS driver_documents (
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('ktp','sim','stnk','selfie')),
  file TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, type)
);

CREATE TABLE IF NOT EXISTS user_blocks (
  a_id INTEGER NOT NULL REFERENCES users(id),
  b_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (a_id, b_id)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Paket hemat: prepaid bundles that discount transport fares for a period.
CREATE TABLE IF NOT EXISTS sub_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  services TEXT NOT NULL,              -- comma separated service keys, e.g. 'ride' or 'ride,car'
  price INTEGER NOT NULL,
  duration_days INTEGER NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent','flat')),
  discount_value INTEGER NOT NULL,
  max_discount INTEGER,                -- per trip cap (percent plans)
  quota INTEGER,                       -- trips per period, NULL = unlimited
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A purchased plan. Terms are copied from the plan so later plan edits never change what was bought.
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  plan_id INTEGER NOT NULL REFERENCES sub_plans(id),
  name TEXT NOT NULL,
  services TEXT NOT NULL,
  discount_type TEXT NOT NULL,
  discount_value INTEGER NOT NULL,
  max_discount INTEGER,
  quota INTEGER,
  used INTEGER NOT NULL DEFAULT 0,
  price INTEGER NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cancelled')),
  auto_renew INTEGER NOT NULL DEFAULT 0,
  renewed_from INTEGER REFERENCES subscriptions(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_subs_user ON subscriptions(user_id, status);

-- Langganan driver: a fee paid by the driver for a lower (usually 0%) commission while active.
CREATE TABLE IF NOT EXISTS driver_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  vehicle TEXT NOT NULL DEFAULT 'any' CHECK (vehicle IN ('any','bike','car')),
  price INTEGER NOT NULL,
  duration_days INTEGER NOT NULL,
  commission_pct INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS driver_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  plan_id INTEGER NOT NULL REFERENCES driver_plans(id),
  name TEXT NOT NULL,
  vehicle TEXT NOT NULL,
  commission_pct INTEGER NOT NULL,
  price INTEGER NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cancelled')),
  auto_renew INTEGER NOT NULL DEFAULT 0,
  renewed_from INTEGER REFERENCES driver_subs(id),
  trips INTEGER NOT NULL DEFAULT 0,
  saved INTEGER NOT NULL DEFAULT 0,    -- extra earnings vs. normal commission
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_driver_subs_user ON driver_subs(user_id, status);

-- Tarik saldo: where a driver's money goes, and each withdrawal request (account copied at request time).
CREATE TABLE IF NOT EXISTS payout_accounts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('bank','ewallet')),
  provider TEXT NOT NULL,
  account_no TEXT NOT NULL,
  holder_name TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  locked_until TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  fee INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  provider TEXT NOT NULL,
  account_no TEXT NOT NULL,
  holder_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','rejected')),
  note TEXT,
  transfer_ref TEXT,
  admin_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status, id);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id, id);

-- Web Push: one row per browser/device that allowed notifications.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);

-- Antar-jemput rutin: a prepaid weekly schedule (e.g. home -> school on weekdays) with a regular driver.
CREATE TABLE IF NOT EXISTS commutes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  service TEXT NOT NULL,
  pickup_name TEXT, pickup_address TEXT, pickup_lat REAL NOT NULL, pickup_lng REAL NOT NULL,
  dest_name TEXT, dest_address TEXT, dest_lat REAL NOT NULL, dest_lng REAL NOT NULL,
  days TEXT NOT NULL,                  -- ISO weekdays '1,2,3,4,5' (1 = Senin)
  go_time TEXT NOT NULL,               -- 'HH:MM' local time
  return_time TEXT,                    -- NULL = one way
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  distance_km REAL NOT NULL,
  eta_min INTEGER NOT NULL,
  fare INTEGER NOT NULL,               -- per trip
  discount INTEGER NOT NULL,           -- per trip
  app_fee INTEGER NOT NULL,            -- per trip
  price INTEGER NOT NULL,              -- per trip = fare + app_fee - discount
  driver_earning INTEGER NOT NULL,     -- per trip
  trips INTEGER NOT NULL,
  total INTEGER NOT NULL,
  route TEXT,
  notes TEXT,
  preferred_driver_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','ended')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_commutes_user ON commutes(user_id);

CREATE TABLE IF NOT EXISTS commute_trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commute_id INTEGER NOT NULL REFERENCES commutes(id),
  leg TEXT NOT NULL CHECK (leg IN ('go','return')),
  trip_date TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,       -- epoch ms of the pickup time
  price INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','ordered','skipped','failed','cancelled')),
  order_id INTEGER REFERENCES orders(id),
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_commute_trips_due ON commute_trips(status, scheduled_at);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  db._txDepth = 0;
  return db;
}

/** Additive column migrations for databases created by older versions. */
const COLUMNS = {
  users: ['is_root INTEGER NOT NULL DEFAULT 0', 'emergency_name TEXT', 'emergency_phone TEXT', 'rating_sum INTEGER NOT NULL DEFAULT 0', 'rating_count INTEGER NOT NULL DEFAULT 0'],
  orders: ['pin TEXT', 'pin_attempts INTEGER NOT NULL DEFAULT 0', 'share_token TEXT', 'driver_rating INTEGER', 'driver_review TEXT',
    'subscription_id INTEGER REFERENCES subscriptions(id)', 'commute_trip_id INTEGER REFERENCES commute_trips(id)',
    'driver_sub_id INTEGER REFERENCES driver_subs(id)', 'sub_bonus INTEGER NOT NULL DEFAULT 0'],
};

function migrate(db) {
  for (const [table, cols] of Object.entries(COLUMNS)) {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const def of cols) if (!have.has(def.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${def}`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_share ON orders(share_token)');
}

/** Run fn atomically. Re-entrant: nested calls join the outer transaction. */
export function tx(db, fn) {
  if (db._txDepth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  db._txDepth++;
  try {
    const result = fn();
    db._txDepth--;
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db._txDepth--;
    db.exec('ROLLBACK');
    throw err;
  }
}
