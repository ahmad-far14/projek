/**
 * Web Push (RFC 8030/8291/8292) with node:crypto only, so offers and trip updates reach the phone
 * even when the PWA is closed or the screen is off.
 *  - VAPID keys come from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, or are generated once and kept in the DB.
 *  - Payloads are encrypted with aes128gcm for the browser's push service.
 *  - Endpoints must belong to a known push service (no requests to arbitrary URLs).
 */
import crypto from 'node:crypto';
import { ctx } from './ctx.js';
import { bad, str } from './errors.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');

// Push services of Chrome/Edge/Android (FCM), Firefox, Windows and Safari/iOS.
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com', '.push.apple.com'];

let vapid = null;
function keys() {
  if (vapid) return vapid;
  let pub = ctx.config.vapidPublicKey;
  let priv = ctx.config.vapidPrivateKey;
  if (!pub || !priv) {
    const row = ctx.db.prepare(`SELECT value FROM settings WHERE key = '_vapid'`).get();
    if (row) ({ pub, priv } = JSON.parse(row.value));
    else {
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.generateKeys();
      pub = b64u(ecdh.getPublicKey());
      priv = b64u(ecdh.getPrivateKey());
      ctx.db.prepare(`INSERT INTO settings (key, value) VALUES ('_vapid', ?)`).run(JSON.stringify({ pub, priv }));
    }
  }
  const p = fromB64u(pub);
  if (p.length !== 65 || fromB64u(priv).length !== 32) throw new Error('VAPID key tidak valid');
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: priv, x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33)) } });
  vapid = { publicKey: pub, key };
  return vapid;
}
export const vapidPublicKey = () => keys().publicKey;
export function resetPushKeys() { vapid = null; }

function vapidHeader(endpoint) {
  const { publicKey, key } = keys();
  const enc = (o) => b64u(JSON.stringify(o));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: ctx.config.vapidSubject })}`;
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${publicKey}`;
}

/** RFC 8291 aes128gcm encryption of one record. */
export function encryptPayload(payload, p256dh, auth) {
  const uaPublic = fromB64u(p256dh);
  const authSecret = fromB64u(auth);
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = crypto.randomBytes(16);
  const hkdf = (ikm, s, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, len));
  const ikm = hkdf(shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

function checkEndpoint(endpoint) {
  let u;
  try { u = new URL(endpoint); } catch { throw bad('Endpoint notifikasi tidak valid'); }
  if (ctx.config.pushAnyEndpoint) return u.href; // tests only
  const ok = u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((h) => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h));
  if (!ok) throw bad('Layanan notifikasi browser ini tidak didukung');
  return u.href;
}

export function saveSubscription(userId, body, userAgent) {
  const endpoint = checkEndpoint(str(body?.endpoint, 'Endpoint', { max: 1000 }));
  const p256dh = str(body?.keys?.p256dh, 'Kunci p256dh', { max: 200 });
  const auth = str(body?.keys?.auth, 'Kunci auth', { max: 100 });
  if (fromB64u(p256dh).length !== 65 || fromB64u(auth).length !== 16) throw bad('Kunci langganan notifikasi tidak valid');
  const db = ctx.db;
  db.prepare(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) VALUES (?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`)
    .run(userId, endpoint, p256dh, auth, String(userAgent || '').slice(0, 200));
  // Keep the 5 most recent devices per user.
  db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN
    (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 5)`).run(userId, userId);
}

export function removeSubscription(userId, endpoint) {
  ctx.db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(userId, String(endpoint || ''));
}

export const pushCount = (userId) => ctx.db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?').get(userId).n;

/**
 * Send a notification to all of a user's devices. Fire-and-forget: failures never break the caller.
 * msg: { title, body, url, tag, urgency?, ttl?, requireInteraction? }
 */
export function sendPush(userId, msg) {
  if (!ctx.config.pushEnabled || !userId) return Promise.resolve(0);
  let subs;
  try { subs = ctx.db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId); } catch { return Promise.resolve(0); }
  if (!subs.length) return Promise.resolve(0);
  const payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url || '/', tag: msg.tag, requireInteraction: !!msg.requireInteraction });
  return Promise.all(subs.map(async (s) => {
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidHeader(s.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
          TTL: String(msg.ttl ?? 3600), Urgency: msg.urgency || 'normal', ...(msg.tag ? { Topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}),
        },
        body: encryptPayload(payload, s.p256dh, s.auth),
        signal: AbortSignal.timeout(8000),
      });
      // Gone/invalid subscriptions are removed; other errors are left for the next attempt.
      if (res.status === 404 || res.status === 410) ctx.db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
      return res.ok ? 1 : 0;
    } catch (e) {
      console.warn('[push] gagal:', e.message);
      return 0;
    }
  })).then((r) => r.reduce((a, b) => a + b, 0));
}

// ---------- which realtime events also become a push notification ----------
const rp = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;
const lastStatus = new Map();
const CUSTOMER_STATUS = {
  accepted: (o) => ({ title: 'Driver ditemukan', body: `${o.driver?.name || 'Driver'} (${o.driver?.plate || ''}) menuju lokasi jemputmu.` }),
  arrived: (o) => ({ title: 'Driver sudah sampai', body: `${o.driver?.name || 'Driver'} menunggu di ${o.pickup?.name || 'titik jemput'}.` }),
  completed: () => ({ title: 'Pesanan selesai', body: 'Terima kasih! Beri penilaian untuk driver-mu.' }),
  no_driver: () => ({ title: 'Driver tidak ditemukan', body: 'Dana sudah dikembalikan. Coba pesan lagi sebentar lagi.' }),
};

/** Called from emitToUser: turns selected socket events into push notifications. */
export function pushForEvent(userId, event, data) {
  if (!ctx.config.pushEnabled) return;
  let msg = null;
  if (event === 'order:offer') {
    const o = data.order;
    msg = { title: `Order baru • ${o.serviceName}`, body: `${rp(o.driverEarning)} • ${data.distanceToPickupKm} km ke jemput • ${o.pickup?.name || ''}`,
      url: '/driver', tag: `offer-${o.id}`, urgency: 'high', ttl: Math.ceil((data.timeoutMs || 20000) / 1000), requireInteraction: true };
  } else if (event === 'order:cancelled') {
    msg = { title: 'Pesanan dibatalkan', body: data.reason || 'Pesanan dibatalkan', url: '/driver', tag: `order-${data.orderId}` };
  } else if (event === 'order:update' && data.customer?.id === userId) {
    if (lastStatus.get(data.id) === data.status) return;
    lastStatus.set(data.id, data.status);
    if (lastStatus.size > 5000) lastStatus.delete(lastStatus.keys().next().value);
    const f = CUSTOMER_STATUS[data.status];
    if (f) msg = { ...f(data), url: `/order/${data.id}`, tag: `order-${data.id}`, urgency: data.status === 'arrived' ? 'high' : 'normal' };
  } else if (event === 'chat:message' && data.senderId !== userId) {
    const isDriver = ctx.db.prepare('SELECT role FROM users WHERE id = ?').get(userId)?.role === 'driver';
    msg = { title: 'Pesan baru', body: data.body.slice(0, 120), url: isDriver ? `/driver/order/${data.orderId}/chat` : `/order/${data.orderId}/chat`, tag: `chat-${data.orderId}` };
  } else if (event === 'withdrawal:update') {
    msg = { title: data.status === 'paid' ? 'Saldo sudah dicairkan' : 'Penarikan saldo ditolak',
      body: data.status === 'paid' ? `${rp(data.amount)} dikirim ke ${data.provider} ${data.accountMasked}.` : `${data.note || 'Hubungi admin.'} Dana dikembalikan ke dompet.`,
      url: '/driver/tarik', tag: `wd-${data.id}` };
  }
  if (msg) sendPush(userId, msg).catch(() => {});
}
