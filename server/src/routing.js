/**
 * Road routing through an OSRM-compatible server (ROUTING_URL). Falls back to the
 * straight-line estimate when not configured or when the router is unreachable.
 */
import { ctx } from './ctx.js';
import { roadKm } from './pricing.js';

const cache = new Map();
const MAX_CACHE = 500;

export async function routeBetween(a, b) {
  const fallback = { km: roadKm(a, b), min: null, geometry: null, source: 'estimate' };
  const base = ctx.config.routingUrl;
  if (!base) return fallback;
  const key = base + '|' + [a.lat, a.lng, b.lat, b.lng].map((n) => n.toFixed(4)).join(',');
  if (cache.has(key)) return cache.get(key);
  try {
    const url = `${base}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=simplified&geometries=geojson`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { 'User-Agent': 'projek-app' } });
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes?.length) throw new Error(data.code || `HTTP ${res.status}`);
    const r = data.routes[0];
    const out = {
      km: Math.max(0.5, Math.round(r.distance / 100) / 10),
      min: Math.max(1, Math.ceil(r.duration / 60)),
      geometry: r.geometry.coordinates.map(([lng, lat]) => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]),
      source: 'osrm',
    };
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, out);
    return out;
  } catch (e) {
    console.warn('[routing] fallback ke estimasi:', e.message);
    return fallback;
  }
}
