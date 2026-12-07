/**
 * Platform settings managed by the root user: branding & theme, tariffs, fees and
 * subscription options. Stored as JSON per section in the `settings` table and applied to
 * the live service catalogue / config on startup and on every change.
 */
import { ctx } from './ctx.js';
import { bad } from './errors.js';
import { SERVICES } from './pricing.js';
import { sniff } from './files.js';

export const THEME_PRESETS = {
  projek: { primary: '#00a82d', accent: '#ff8a00' },
  laut: { primary: '#1e6fe8', accent: '#ffb300' },
  anggur: { primary: '#7b3fe4', accent: '#ff5c8a' },
  merah: { primary: '#d32f2f', accent: '#ffa000' },
  senja: { primary: '#ef6c00', accent: '#2962ff' },
  toska: { primary: '#00897b', accent: '#ff7043' },
  malam: { primary: '#22c55e', accent: '#f59e0b', mode: 'dark' },
};

const FARE_KEYS = Object.keys(SERVICES).filter((k) => SERVICES[k].kind !== 'digital');
const DEFAULT_SERVICES = Object.fromEntries(Object.entries(SERVICES).map(([k, s]) => [k, { ...s }]));

function defaults() {
  return {
    brand: { name: 'Projek', tagline: 'Ojek Online Serba Bisa', logo: null },
    theme: { preset: 'projek', primary: '#00a82d', accent: '#ff8a00', mode: 'light', radius: 'normal', font: 'inter' },
    fees: { commissionPct: Math.round(ctx.config.envCommissionRate * 100), appFee: ctx.config.envAppFee, withdrawMin: 20000, withdrawFee: 0 },
    services: Object.fromEntries(Object.entries(DEFAULT_SERVICES).map(([k, s]) => [k,
      s.kind === 'digital' ? { enabled: true } : { enabled: true, base: s.base, perKm: s.perKm, min: s.min }])),
    subscription: { plansEnabled: true, driverPlansEnabled: true, commuteEnabled: true, commuteDiscountPct: 15, commuteLeadMin: 20, commuteMaxWeeks: 4 },
  };
}
export const SECTIONS = ['brand', 'theme', 'fees', 'services', 'subscription'];

const merge = (base, over) => {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], v) : v;
  }
  return out;
};

/** Load settings from the DB and apply them to the running service. */
export function loadSettings() {
  if (ctx.config.envCommissionRate === undefined) {
    ctx.config.envCommissionRate = ctx.config.commissionRate;
    ctx.config.envAppFee = ctx.config.appFee;
  }
  let s = defaults();
  for (const row of ctx.db.prepare('SELECT key, value FROM settings').all()) {
    if (!SECTIONS.includes(row.key)) continue;
    try { s = { ...s, [row.key]: merge(s[row.key], JSON.parse(row.value)) }; } catch { /* ignore corrupt row */ }
  }
  apply(s);
  return s;
}

function apply(s) {
  ctx.settings = s;
  ctx.config.commissionRate = s.fees.commissionPct / 100;
  ctx.config.appFee = s.fees.appFee;
  for (const [k, def] of Object.entries(DEFAULT_SERVICES)) {
    const o = s.services[k] || {};
    Object.assign(SERVICES[k], def, { enabled: o.enabled !== false });
    if (def.kind !== 'digital') Object.assign(SERVICES[k], { base: o.base ?? def.base, perKm: o.perKm ?? def.perKm, min: o.min ?? def.min });
  }
}

export const settings = () => ctx.settings;

/** What every client (even logged out) may see: branding, theme, enabled services and features. */
export function publicSettings() {
  const s = ctx.settings;
  return {
    brand: s.brand,
    theme: s.theme,
    services: Object.fromEntries(Object.keys(SERVICES).map((k) => [k, SERVICES[k].enabled !== false])),
    features: { plans: !!s.subscription.plansEnabled, commute: !!s.subscription.commuteEnabled },
  };
}

// ---------- validation per section ----------
const HEX = /^#[0-9a-f]{6}$/i;
const bool = (v, name) => { if (typeof v !== 'boolean') throw bad(`${name} harus ya/tidak`); return v; };
const num = (v, name, min, max, { int = true } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || (int && !Number.isInteger(n)) || n < min || n > max) throw bad(`${name} harus angka ${min}–${max.toLocaleString('id-ID')}`);
  return n;
};
const text = (v, name, min, max) => {
  if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max) throw bad(`${name} harus ${min}–${max} karakter`);
  return v.trim();
};

const LOGO_MAX = 200 * 1024;
function logo(v) {
  if (v === null || v === '') return null;
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(v));
  if (!m) throw bad('Logo harus gambar PNG, JPG, atau WebP');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > LOGO_MAX) throw bad('Ukuran logo maksimal 200 KB');
  const kind = sniff(buf);
  if (!kind) throw bad('Logo harus gambar PNG, JPG, atau WebP');
  return `data:image/${kind === 'jpg' ? 'jpeg' : kind};base64,${m[2]}`;
}

const VALIDATE = {
  brand: (p) => {
    const o = {};
    if ('name' in p) o.name = text(p.name, 'Nama aplikasi', 2, 30);
    if ('tagline' in p) o.tagline = text(p.tagline, 'Slogan', 0, 60);
    if ('logo' in p) o.logo = logo(p.logo);
    return o;
  },
  theme: (p) => {
    const o = {};
    if ('preset' in p) { if (p.preset !== 'custom' && !THEME_PRESETS[p.preset]) throw bad('Tema tidak dikenal'); o.preset = p.preset; }
    for (const k of ['primary', 'accent']) if (k in p) { if (!HEX.test(p[k])) throw bad('Warna harus format #RRGGBB'); o[k] = p[k].toLowerCase(); }
    if ('mode' in p) { if (!['light', 'dark'].includes(p.mode)) throw bad('Mode tidak valid'); o.mode = p.mode; }
    if ('radius' in p) { if (!['sharp', 'normal', 'round'].includes(p.radius)) throw bad('Sudut tidak valid'); o.radius = p.radius; }
    if ('font' in p) { if (!['inter', 'system', 'serif'].includes(p.font)) throw bad('Huruf tidak valid'); o.font = p.font; }
    return o;
  },
  fees: (p) => {
    const o = {};
    if ('commissionPct' in p) o.commissionPct = num(p.commissionPct, 'Komisi (%)', 0, 50);
    if ('appFee' in p) o.appFee = num(p.appFee, 'Biaya aplikasi', 0, 20000);
    if ('withdrawMin' in p) o.withdrawMin = num(p.withdrawMin, 'Minimal tarik saldo', 10000, 1000000);
    if ('withdrawFee' in p) o.withdrawFee = num(p.withdrawFee, 'Biaya tarik saldo', 0, 10000);
    return o;
  },
  services: (p) => {
    const o = {};
    for (const [k, v] of Object.entries(p || {})) {
      if (!SERVICES[k] || !v || typeof v !== 'object') throw bad('Layanan tidak dikenal');
      const name = SERVICES[k].name;
      const e = {};
      if ('enabled' in v) e.enabled = bool(v.enabled, `${name} aktif`);
      if (FARE_KEYS.includes(k)) {
        if ('base' in v) e.base = num(v.base, `${name}: tarif dasar`, 0, 1_000_000);
        if ('perKm' in v) e.perKm = num(v.perKm, `${name}: tarif per km`, 0, 100_000);
        if ('min' in v) e.min = num(v.min, `${name}: tarif minimum`, 0, 1_000_000);
      }
      o[k] = e;
    }
    return o;
  },
  subscription: (p) => {
    const o = {};
    if ('plansEnabled' in p) o.plansEnabled = bool(p.plansEnabled, 'Paket hemat');
    if ('driverPlansEnabled' in p) o.driverPlansEnabled = bool(p.driverPlansEnabled, 'Langganan driver');
    if ('commuteEnabled' in p) o.commuteEnabled = bool(p.commuteEnabled, 'Antar-jemput rutin');
    if ('commuteDiscountPct' in p) o.commuteDiscountPct = num(p.commuteDiscountPct, 'Diskon antar-jemput (%)', 0, 50);
    if ('commuteLeadMin' in p) o.commuteLeadMin = num(p.commuteLeadMin, 'Cari driver (menit sebelum jemput)', 10, 60);
    if ('commuteMaxWeeks' in p) o.commuteMaxWeeks = num(p.commuteMaxWeeks, 'Maksimal minggu', 1, 8);
    return o;
  },
};

export function audit(userId, action, detail) {
  ctx.db.prepare('INSERT INTO audit_log (user_id, action, detail) VALUES (?,?,?)')
    .run(userId ?? null, action, detail == null ? null : typeof detail === 'string' ? detail : JSON.stringify(detail));
}

/** Validate and save one section. Returns the new full settings. */
export function updateSection(section, patch, user) {
  if (!SECTIONS.includes(section)) throw bad('Bagian pengaturan tidak dikenal');
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw bad('Data pengaturan tidak valid');
  const clean = VALIDATE[section](patch);
  if (section === 'theme' && clean.preset && THEME_PRESETS[clean.preset]) {
    // Picking a preset sets its colours (and mode) unless the caller overrides them explicitly.
    const pr = THEME_PRESETS[clean.preset];
    for (const k of ['primary', 'accent', 'mode']) if (pr[k] && !(k in clean)) clean[k] = pr[k];
    if (!pr.mode && !('mode' in clean)) clean.mode = 'light';
  }
  const next = merge(ctx.settings[section], clean);
  const svc = section === 'services' ? next : null;
  if (svc) {
    for (const k of FARE_KEYS) if (svc[k].min < svc[k].base) throw bad(`${SERVICES[k].name}: tarif minimum tidak boleh di bawah tarif dasar`);
  }
  // Store only the difference from the defaults' shape: the whole section is small, so keep it simple.
  ctx.db.prepare(`INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?,?,?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(section, JSON.stringify(next), user?.id ?? null);
  apply({ ...ctx.settings, [section]: next });
  const logged = section === 'brand' && 'logo' in clean ? { ...clean, logo: clean.logo ? '(gambar baru)' : null } : clean;
  audit(user?.id, `settings.${section}`, logged);
  ctx.io?.emit('settings:update', publicSettings());
  return ctx.settings;
}

/** Reset one section to its defaults. */
export function resetSection(section, user) {
  if (!SECTIONS.includes(section)) throw bad('Bagian pengaturan tidak dikenal');
  ctx.db.prepare('DELETE FROM settings WHERE key = ?').run(section);
  apply({ ...ctx.settings, [section]: defaults()[section] });
  audit(user?.id, `settings.${section}.reset`, null);
  ctx.io?.emit('settings:update', publicSettings());
  return ctx.settings;
}
