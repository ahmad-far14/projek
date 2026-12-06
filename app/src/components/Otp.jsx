import { useCallback, useEffect, useState } from 'react';
import { Field } from './ui.jsx';

/** OTP request state: send code, resend cooldown, dev code hint. */
export function useOtp(api) {
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState(null);
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);
  const send = useCallback(async (phone, purpose) => {
    setSending(true);
    try {
      const r = await api.post('/auth/otp', { phone, purpose });
      setSent(true); setDevCode(r.devCode || null); setCooldown(60);
    } finally { setSending(false); }
  }, [api]);
  const reset = useCallback(() => { setSent(false); setDevCode(null); }, []);
  return { sent, devCode, cooldown, sending, send, reset };
}

export function OtpField({ otp, value, onChange, onResend, phone }) {
  return (
    <>
      <p className="small muted">Kode 6 digit sudah dikirim ke <b>{phone}</b>.</p>
      {otp.devCode && <p className="warn">Mode development – kode OTP: <b>{otp.devCode}</b></p>}
      <Field label="Kode OTP">
        <input className="otp-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••"
          value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} required />
      </Field>
      <p className="small center">
        {otp.cooldown > 0 ? <span className="muted">Kirim ulang dalam {otp.cooldown} detik</span>
          : <button type="button" className="link" onClick={onResend} disabled={otp.sending}>Kirim ulang kode</button>}
      </p>
    </>
  );
}
