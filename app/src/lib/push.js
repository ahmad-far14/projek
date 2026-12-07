/** Web Push in the browser: ask permission, subscribe through the service worker, register with the server. */
const fromB64u = (s) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** iPhone/iPad only allow push for a PWA added to the Home Screen. */
export const needsInstall = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches && !navigator.standalone;
export const pushPermission = () => (pushSupported() ? Notification.permission : 'unsupported');

async function registration() {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing) return existing;
  await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

/** Subscribe this device for the signed-in user. Asks for permission when `ask` is true. */
export async function enablePush(api, { ask = true } = {}) {
  if (!pushSupported()) throw new Error('Browser ini tidak mendukung notifikasi');
  if (needsInstall()) throw new Error('Di iPhone, tambahkan aplikasi ke Layar Utama dulu (Bagikan → Tambah ke Layar Utama), lalu buka dari sana.');
  let perm = Notification.permission;
  if (perm === 'default' && ask) perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifikasi diblokir. Izinkan dari pengaturan situs di browser.' : 'Izin notifikasi belum diberikan');
  const { publicKey } = await api.get('/push/key');
  if (!publicKey) throw new Error('Notifikasi belum diaktifkan di server');
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  const key = fromB64u(publicKey);
  // Server key changed (e.g. new VAPID keys): start over.
  if (sub && sub.options?.applicationServerKey && !new Uint8Array(sub.options.applicationServerKey).every((b, i) => b === key[i])) {
    await sub.unsubscribe(); sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return api.post('/push/subscribe', sub.toJSON());
}

/** Before logging out: stop sending this user's notifications to this device. */
export async function disablePushForUser(api) {
  try {
    if (!pushSupported()) return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await api.post('/push/unsubscribe', { endpoint: sub.endpoint });
  } catch { /* best effort */ }
}
