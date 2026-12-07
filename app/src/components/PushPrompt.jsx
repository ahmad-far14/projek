import { useEffect, useState } from 'react';
import { useSession, useToast } from '../lib/session.jsx';
import { enablePush, needsInstall, pushPermission, pushSupported } from '../lib/push.js';
import { Button } from './ui.jsx';

/**
 * Card asking to turn on notifications. When permission is already granted it silently makes sure
 * this device is registered for the signed-in user and renders nothing.
 */
export default function PushPrompt({ text = 'Dapat kabar order & perjalanan walau aplikasi tertutup.', compact = false }) {
  const { api, user } = useSession();
  const toast = useToast();
  const [perm, setPerm] = useState(pushPermission());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user && perm === 'granted') enablePush(api, { ask: false }).catch(() => {});
  }, [user?.id, perm, api]);

  if (!user || perm === 'granted') return null;
  if (!pushSupported() && !needsInstall()) return null;

  const turnOn = async () => {
    setBusy(true);
    try { await enablePush(api); setPerm('granted'); toast('Notifikasi aktif', 'success'); }
    catch (e) { toast(e.message, 'error'); setPerm(pushPermission()); } finally { setBusy(false); }
  };
  return (
    <div className={`push-prompt ${compact ? 'compact' : ''}`}>
      <span className="push-ic">🔔</span>
      <div className="grow">
        <b>{perm === 'denied' ? 'Notifikasi diblokir' : 'Aktifkan notifikasi'}</b>
        <small>{perm === 'denied' ? 'Buka pengaturan situs di browser, izinkan Notifikasi, lalu muat ulang.' : needsInstall() ? 'Di iPhone: Bagikan → Tambah ke Layar Utama, lalu buka dari ikon itu.' : text}</small>
      </div>
      {perm !== 'denied' && !needsInstall() && <Button className="sm" loading={busy} onClick={turnOn}>Aktifkan</Button>}
    </div>
  );
}
