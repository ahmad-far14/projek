/**
 * Branding & theme set by the root user. Loaded once at startup (cached in localStorage so the
 * first paint already has the right colours), applied as CSS variables, and updated live over
 * the socket when root changes them.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'projek.settings';
const DEFAULT = {
  brand: { name: 'Projek', tagline: 'Ojek Online Serba Bisa', logo: null },
  theme: { primary: '#00a82d', accent: '#ff8a00', mode: 'light', radius: 'normal', font: 'inter' },
  services: {},
  features: { plans: true, commute: true },
};
const FONTS = {
  inter: "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  system: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  serif: "Georgia, 'Times New Roman', 'Noto Serif', serif",
};
const RADIUS = { sharp: '6px', normal: '16px', round: '24px' };

let current = (() => { try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return DEFAULT; } })();
const listeners = new Set();

/** Write theme values to CSS variables (also used for the root's live preview). */
export function applyTheme(theme) {
  const t = { ...DEFAULT.theme, ...theme };
  const root = document.documentElement;
  root.style.setProperty('--green', t.primary);
  root.style.setProperty('--orange', t.accent);
  root.style.setProperty('--radius', RADIUS[t.radius] || RADIUS.normal);
  root.style.setProperty('--font', FONTS[t.font] || FONTS.inter);
  root.dataset.theme = t.mode === 'dark' ? 'dark' : 'light';
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta); }
  meta.content = t.primary;
}

export function applySettings(s) {
  if (!s) return;
  current = { ...DEFAULT, ...s, brand: { ...DEFAULT.brand, ...s.brand }, theme: { ...DEFAULT.theme, ...s.theme } };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* quota (big logo): fine */ }
  applyTheme(current.theme);
  document.title = `${current.brand.name} – ${current.brand.tagline || ''}`.replace(/ – $/, '');
  for (const l of listeners) l();
}

export function loadSettings() {
  applyTheme(current.theme);
  return fetch('/api/settings').then((r) => (r.ok ? r.json() : null)).then(applySettings).catch(() => {});
}

export const getSettings = () => current;
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
export const useSettings = () => useSyncExternalStore(subscribe, getSettings);
export const useBrand = () => useSettings().brand;
