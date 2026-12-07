import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { ctx } from './ctx.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { seed, ensureDemoRoot } from './seed.js';
import { HttpError, phone as phoneV } from './errors.js';
import { hashPassword } from './auth.js';
import { initRealtime } from './realtime.js';
import { resumeSearches, shutdownMatching } from './matching.js';
import { startSimulator, stopSimulator } from './simulator.js';
import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import orderRoutes from './routes/orders.js';
import driverRoutes from './routes/driver.js';
import walletRoutes from './routes/wallet.js';
import digitalRoutes from './routes/digital.js';
import adminRoutes from './routes/admin.js';
import paymentRoutes from './routes/payments.js';
import safetyRoutes, { trackRoutes } from './routes/safety.js';
import { serveFile } from './files.js';
import { startSafetyMonitor, stopSafetyMonitor } from './safety.js';
import { loadSettings, publicSettings } from './settings.js';
import rootRoutes from './routes/root.js';
import subscriptionRoutes, { adminSubscriptionRoutes } from './routes/subscriptions.js';
import payoutRoutes, { adminWithdrawalRoutes, pushRoutes } from './routes/payouts.js';
import { resetPushKeys } from './push.js';
import { startSubscriptionWorker, stopSubscriptionWorker } from './subscriptions.js';

/**
 * Production setup. The first admin (ADMIN_PHONE / ADMIN_PASSWORD, only when no admin exists) is
 * the root. ROOT_PHONE / ROOT_PASSWORD creates a root account, or promotes the existing admin
 * with that phone, when the database has no root yet.
 */
function bootstrapAdmin(config) {
  const db = ctx.db;
  if (config.adminPhone && config.adminPassword && !db.prepare(`SELECT 1 FROM users WHERE role = 'admin'`).get()) {
    if (config.adminPassword.length < 10) throw new Error('ADMIN_PASSWORD minimal 10 karakter');
    const ph = phoneV(config.adminPhone, 'ADMIN_PHONE');
    db.prepare(`INSERT INTO users (name, phone, password_hash, role, is_root) VALUES ('Root', ?, ?, 'admin', 1)`).run(ph, hashPassword(config.adminPassword));
    console.log(`Akun root awal dibuat untuk ${ph}`);
  }
  if (config.rootPhone && !db.prepare('SELECT 1 FROM users WHERE is_root = 1').get()) {
    const ph = phoneV(config.rootPhone, 'ROOT_PHONE');
    const u = db.prepare('SELECT * FROM users WHERE phone = ?').get(ph);
    if (u) {
      if (u.role !== 'admin') throw new Error('ROOT_PHONE sudah dipakai akun non-admin');
      db.prepare('UPDATE users SET is_root = 1 WHERE id = ?').run(u.id);
    } else {
      if (config.rootPassword.length < 10) throw new Error('ROOT_PASSWORD minimal 10 karakter');
      db.prepare(`INSERT INTO users (name, phone, password_hash, role, is_root) VALUES ('Root', ?, ?, 'admin', 1)`).run(ph, hashPassword(config.rootPassword));
    }
    console.log(`Akun root: ${ph}`);
  }
}

export async function createServer(overrides = {}) {
  const config = loadConfig(overrides);
  ctx.config = config;
  ctx.db = openDb(config.dbFile);
  if (config.seed) { seed(ctx.db); ensureDemoRoot(ctx.db); }
  bootstrapAdmin(config);
  loadSettings();
  resetPushKeys();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // Photo uploads (incident evidence, driver documents) get a larger body limit than the rest of the API.
  const UPLOAD_PATHS = [/^\/api\/safety\/incidents\/\d+\/photos$/, /^\/api\/admin\/incidents\/\d+\/photos$/, /^\/api\/driver\/documents$/, /^\/api\/root\/settings\/brand$/];
  const jsonSmall = express.json({ limit: '100kb' });
  const jsonLarge = express.json({ limit: '5mb' });
  app.use((req, res, next) => (UPLOAD_PATHS.some((re) => re.test(req.path)) ? jsonLarge : jsonSmall)(req, res, next));
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.get('/api/settings', (_req, res) => res.json(publicSettings()));
  app.use('/api/auth', authRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/driver', driverRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/digital', digitalRoutes);
  app.use('/api/root', rootRoutes);
  app.use('/api/subscriptions', subscriptionRoutes);
  app.use('/api/admin/subscriptions', adminSubscriptionRoutes);
  app.use('/api/admin/withdrawals', adminWithdrawalRoutes);
  app.use('/api/payout', payoutRoutes);
  app.use('/api/push', pushRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/safety', safetyRoutes);
  app.use('/api/track', trackRoutes);
  app.get('/api/files/:name', serveFile);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint tidak ditemukan')));

  // Serve the built PWA (customer "/", driver "/driver", admin "/admin") with SPA fallback.
  // The install manifest follows the root's branding & theme.
  app.get('/manifest.webmanifest', (_req, res) => {
    const { brand, theme } = publicSettings();
    let base = {};
    try { base = JSON.parse(fs.readFileSync(path.join(config.staticDir, 'manifest.webmanifest'), 'utf8')); } catch { /* dev: no build */ }
    res.type('application/manifest+json').set('Cache-Control', 'no-cache').json({
      ...base, name: `${brand.name} – ${brand.tagline}`.slice(0, 60), short_name: brand.name, theme_color: theme.primary,
      ...(theme.mode === 'dark' ? { background_color: '#0f1317' } : {}),
    });
  });

  if (fs.existsSync(config.staticDir)) {
    app.use(express.static(config.staticDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => res.sendFile(path.join(config.staticDir, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Ukuran data terlalu besar' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format JSON tidak valid' });
    console.error(err);
    res.status(500).json({ error: 'Terjadi kesalahan pada server' });
  });

  const server = http.createServer(app);
  initRealtime(server);
  resumeSearches();
  startSafetyMonitor();
  startSubscriptionWorker();
  if (config.simulator) startSimulator();
  if (config.production) {
    const warn = [];
    if (!process.env.JWT_SECRET) warn.push('JWT_SECRET belum diisi (memakai secret yang dibuat otomatis)');
    if (config.smsProvider === 'log') warn.push('SMS_PROVIDER=log: kode OTP hanya dicetak ke log, tidak terkirim ke pengguna');
    if (!config.midtransServerKey) warn.push(config.allowSimulation ? 'MIDTRANS_SERVER_KEY kosong + ALLOW_SIMULATION=1: top up SIMULASI (saldo gratis!)' : 'MIDTRANS_SERVER_KEY kosong: top up dinonaktifkan');
    if (config.allowSimulation) warn.push('ALLOW_SIMULATION=1: pulsa/tagihan/tiket masih simulasi');
    if (!config.routingUrl) warn.push('ROUTING_URL kosong: jarak memakai estimasi garis lurus');
    for (const w of warn) console.warn(`[PERINGATAN] ${w}`);
  }

  return {
    app,
    server,
    config,
    listen(port = config.port) {
      return new Promise((resolve) => server.listen(port, () => resolve(server.address().port)));
    },
    async close() {
      stopSimulator();
      stopSafetyMonitor();
      stopSubscriptionWorker();
      shutdownMatching();
      ctx.io?.close();
      await new Promise((r) => server.close(() => r()));
      ctx.db.close();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const srv = await createServer();
  const port = await srv.listen();
  console.log(`Projek API berjalan di http://localhost:${port}`);
  const stop = async () => { await srv.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
