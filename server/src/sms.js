import { ctx } from './ctx.js';

/** Send an SMS/WhatsApp message through the configured provider. */
export async function sendMessage(phone, text) {
  const { smsProvider, fonnteToken } = ctx.config;
  if (smsProvider === 'fonnte') {
    if (!fonnteToken) throw new Error('FONNTE_TOKEN belum diisi');
    const body = new URLSearchParams({ target: phone, message: text, countryCode: '62' });
    const res = await fetch('https://api.fonnte.com/send', { method: 'POST', headers: { Authorization: fonnteToken }, body, signal: AbortSignal.timeout(10000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.status === false) throw new Error(data.reason || `Fonnte gagal (${res.status})`);
    return;
  }
  // Development: just log it.
  console.log(`[sms] ke ${phone}: ${text}`);
}
