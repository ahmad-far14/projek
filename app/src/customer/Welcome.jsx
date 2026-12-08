import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Logo, Button, BrandName } from '../components/ui.jsx';
import { getSettings } from '../lib/theme.js';

const SLIDES = [
  { art: '🛵📍', title: 'Pesan Ojek\nKapan Saja', text: 'Bepergian jadi lebih mudah, cepat, dan aman dengan Projek.', cta: 'Mulai' },
  { art: '🍛🛍️', title: 'Pesan Makanan\ndan Belanja', text: 'Dari kuliner favorit sampai kebutuhan harian, semua ada di Projek.', cta: 'Lanjut' },
  { art: '📦💨', title: 'Kirim Paket\ndengan Cepat', text: 'Kirim barang dan dokumen lebih praktis, aman, dan terpercaya.', cta: 'Lanjut' },
];

export default function Welcome() {
  const nav = useNavigate();
  const [splash, setSplash] = useState(true);
  const [i, setI] = useState(0);
  useEffect(() => { const t = setTimeout(() => setSplash(false), 1400); return () => clearTimeout(t); }, []);
  const finish = () => { localStorage.setItem('projek.onboarded', '1'); nav(localStorage.getItem('projek.customer.token') ? '/' : '/login', { replace: true }); };

  if (splash) {
    return (
      <div className="splash">
        <Logo size={96} />
        <h1><BrandName /></h1>
        <p>{getSettings().brand.tagline}</p>
        <div className="splash-rider">🛵</div>
      </div>
    );
  }
  const s = SLIDES[i];
  return (
    <div className="onboarding">
      <button className="skip" onClick={finish}>Lewati</button>
      <div className="onb-art"><span>{s.art}</span></div>
      <h2>{s.title.split('\n').map((l) => <span key={l}>{l}<br /></span>)}</h2>
      <p className="muted">{s.text}</p>
      <div className="dots">{SLIDES.map((_, k) => <span key={k} className={k === i ? 'on' : ''} />)}</div>
      <Button className="block" onClick={() => (i < SLIDES.length - 1 ? setI(i + 1) : finish())}>{i === SLIDES.length - 1 ? 'Masuk / Daftar' : s.cta}</Button>
    </div>
  );
}
