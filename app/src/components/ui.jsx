import { useNavigate } from 'react-router-dom';
import Icon from './Icon.jsx';
import { useBrand } from '../lib/theme.js';

/** The app name chosen by root (default "Projek"). */
export function BrandName({ suffix = '' }) {
  const { name } = useBrand();
  return <>{name}{suffix}</>;
}

export function Logo({ size = 40, white = true }) {
  const { logo, name } = useBrand();
  if (logo) return <img src={logo} width={size} height={size} alt={name} className="logo-img" />;
  return <SvgLogo size={size} white={white} />;
}

function SvgLogo({ size, white }) {
  const fg = white ? '#fff' : 'var(--green)';
  const bg = white ? 'var(--green)' : '#fff';
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="Projek">
      <path d="M32 4C19 4 9 14 9 26.5 9 42 32 60 32 60s23-18 23-33.5C55 14 45 4 32 4z" fill={fg} />
      <path d="M26 15h8c6 0 10 4 10 9.5S40 34 34 34h-3v8h-5zm5 5v9h3c3 0 5-1.8 5-4.5S37 20 34 20z" fill={bg} />
    </svg>
  );
}

export function Header({ title, back = true, right, onBack, transparent }) {
  const nav = useNavigate();
  return (
    <header className={`topbar ${transparent ? 'transparent' : ''}`}>
      {back ? (
        <button className="icon-btn" onClick={onBack || (() => (window.history.length > 1 ? nav(-1) : nav('/')))} aria-label="Kembali">
          <Icon name="back" />
        </button>
      ) : <span className="icon-btn" />}
      <h1>{title}</h1>
      <div className="topbar-right">{right || <span className="icon-btn" />}</div>
    </header>
  );
}

export function Button({ children, variant = 'primary', loading, className = '', ...rest }) {
  return (
    <button className={`btn btn-${variant} ${className}`} disabled={loading || rest.disabled} {...rest}>
      {loading ? <span className="spinner sm" /> : children}
    </button>
  );
}

export function Sheet({ open, onClose, title, children, full }) {
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className={`sheet ${full ? 'full' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="sheet-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Tutup"><Icon name="x" /></button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export const Spinner = ({ label }) => <div className="center-pad"><span className="spinner" />{label && <p className="muted">{label}</p>}</div>;

export function Empty({ icon = '📭', title, text, action }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {text && <p className="muted">{text}</p>}
      {action}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="error-box">
      <span>{error.message || String(error)}</span>
      {onRetry && <button className="link" onClick={onRetry}>Coba lagi</button>}
    </div>
  );
}

export function Stars({ value = 0, onChange, size = 32 }) {
  return (
    <div className="stars" role={onChange ? 'radiogroup' : undefined}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className={`star ${n <= value ? 'on' : ''}`} style={{ fontSize: size }}
          onClick={onChange ? () => onChange(n) : undefined} disabled={!onChange} aria-label={`${n} bintang`}>★</button>
      ))}
    </div>
  );
}

export function Avatar({ name = '?', size = 48, emoji }) {
  const initials = name.split(' ').map((s) => s[0]).slice(0, 2).join('').toUpperCase();
  return <div className="avatar" style={{ width: size, height: size, fontSize: size * (emoji ? 0.55 : 0.38) }}>{emoji || initials}</div>;
}

export function Field({ label, children, hint }) {
  return (
    <label className="field">
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}
