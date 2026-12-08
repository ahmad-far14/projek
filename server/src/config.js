import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR || path.join(serverRoot, 'data');

function loadJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  // Dev fallback: generate once and persist so tokens survive restarts.
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, '.jwt-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

export function loadConfig(overrides = {}) {
  const cfg = {
    port: num(process.env.PORT, 4000),
    dbFile: process.env.DB_FILE || path.join(dataDir, 'projek.db'),
    staticDir: process.env.STATIC_DIR || path.resolve(serverRoot, '..', 'app', 'dist'),
    offerTimeoutMs: num(process.env.OFFER_TIMEOUT_MS, 20000), // driver has 20s to respond
    searchTimeoutMs: num(process.env.SEARCH_TIMEOUT_MS, 120000), // give up after 2 min
    retryMs: num(process.env.MATCH_RETRY_MS, 3000),
    searchRadiusKm: num(process.env.SEARCH_RADIUS_KM, 10),
    commissionRate: num(process.env.COMMISSION_RATE, 0.2),
    appFee: num(process.env.APP_FEE, 2000),
    driverMinBalance: num(process.env.DRIVER_MIN_BALANCE, -50000),
    production: process.env.NODE_ENV === 'production',
    // Demo data (known passwords) and bot drivers are development-only unless explicitly enabled.
    seed: process.env.SEED ? process.env.SEED === '1' : process.env.NODE_ENV !== 'production',
    // One-tap "Masuk sebagai ..." buttons on the login pages (demo accounts). Default: on whenever demo data is seeded.
    demoLogin: process.env.DEMO_LOGIN ? process.env.DEMO_LOGIN === '1' : (process.env.SEED ? process.env.SEED === '1' : process.env.NODE_ENV !== 'production'),
    simulator: process.env.SIMULATOR ? process.env.SIMULATOR === '1' : process.env.NODE_ENV !== 'production',
    // Simulated top up & digital products are blocked in production unless explicitly allowed.
    allowSimulation: process.env.ALLOW_SIMULATION ? process.env.ALLOW_SIMULATION === '1' : process.env.NODE_ENV !== 'production',
    adminPhone: process.env.ADMIN_PHONE || '',
    adminPassword: process.env.ADMIN_PASSWORD || '',
    rootPhone: process.env.ROOT_PHONE || '',
    rootPassword: process.env.ROOT_PASSWORD || '',
    tzOffsetMin: num(process.env.TZ_OFFSET_MIN, 420), // schedules are in local time (WIB = UTC+7)
    subTickMs: num(process.env.SUB_TICK_MS, 30000), // subscription expiry/renewal & commute dispatch check
    // OTP: in development the code is also returned in the API response so it can be tested without SMS.
    exposeOtp: process.env.EXPOSE_OTP ? process.env.EXPOSE_OTP === '1' : process.env.NODE_ENV !== 'production',
    smsProvider: process.env.SMS_PROVIDER || 'log', // 'log' | 'fonnte'
    fonnteToken: process.env.FONNTE_TOKEN || '',
    // Midtrans Snap (top up). Empty server key => simulated top up.
    midtransServerKey: process.env.MIDTRANS_SERVER_KEY || '',
    midtransProduction: process.env.MIDTRANS_IS_PRODUCTION === '1',
    publicUrl: process.env.PUBLIC_URL || '',
    // OSRM-compatible routing server, e.g. https://router.project-osrm.org. Empty => straight-line estimate.
    routingUrl: (process.env.ROUTING_URL || '').replace(/\/$/, ''),
    // Web Push. Without VAPID_* keys a key pair is generated once and stored in the database.
    pushEnabled: process.env.PUSH_ENABLED ? process.env.PUSH_ENABLED === '1' : true,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
    vapidSubject: process.env.VAPID_SUBJECT || process.env.PUBLIC_URL || 'mailto:admin@localhost',
    pushAnyEndpoint: false, // tests only
    // After a driver changes their payout account, withdrawals wait this long (minutes).
    payoutAccountCooldownMin: num(process.env.PAYOUT_ACCOUNT_COOLDOWN_MIN, 60),
    uploadDir: process.env.UPLOAD_DIR || path.join(dataDir, 'uploads'),
    ...overrides,
    // Trip safety monitoring thresholds (see safety.js).
    safety: {
      trailIntervalMs: 4000, // store a breadcrumb at most every 4s per trip
      crashSpeedKmh: 30, // moving at least this fast...
      crashStopKmh: 3, // ...then (almost) stopped on the next fix => possible crash
      stopMs: 5 * 60000, // stationary this long mid-trip => check in
      stopRadiusM: 50,
      deviationKm: 1, // this far off the planned route => check in
      signalLostMs: 3 * 60000, // no GPS from the driver this long mid-trip => check in
      checkTimeoutMs: 60000, // unanswered check-in => escalate to admin + emergency contacts
      crashCheckTimeoutMs: 30000,
      cooldownMs: 5 * 60000, // don't repeat the same kind of check on a trip within this window
      tickMs: 15000,
      ...(overrides.safety || {}),
    },
  };
  if (!cfg.jwtSecret) cfg.jwtSecret = loadJwtSecret();
  return cfg;
}
