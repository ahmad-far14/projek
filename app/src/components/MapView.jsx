import { useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Polyline, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export const JAKARTA = { lat: -6.2, lng: 106.8456 };

const pin = (color, glyph = '') => L.divIcon({
  className: 'map-pin',
  html: `<div class="pin" style="--c:${color}"><span>${glyph}</span></div>`,
  iconSize: [34, 44],
  iconAnchor: [17, 42],
});
export const ICONS = {
  pickup: pin('#00A82D', '●'),
  dest: pin('#E53935', '●'),
  merchant: pin('#FF7A00', '🍴'),
  me: L.divIcon({ className: 'map-pin', html: '<div class="me-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
  bike: L.divIcon({ className: 'map-pin', html: '<div class="vehicle">🛵</div>', iconSize: [36, 36], iconAnchor: [18, 18] }),
  car: L.divIcon({ className: 'map-pin', html: '<div class="vehicle">🚗</div>', iconSize: [36, 36], iconAnchor: [18, 18] }),
};

function Fit({ points, padding, fitKey }) {
  const map = useMap();
  // Refit only when fitKey changes (if given) so live driver movement doesn't keep re-zooming the map.
  const key = fitKey ?? points.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('|');
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) map.setView([points[0].lat, points[0].lng], Math.max(map.getZoom(), 15));
    else map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [padding, padding], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

function Clicks({ onClick }) {
  useMapEvents({ click: (e) => onClick?.({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

function Resize() {
  const map = useMap();
  useEffect(() => { const t = setTimeout(() => map.invalidateSize(), 150); return () => clearTimeout(t); }, [map]);
  return null;
}

/**
 * markers: [{ id, lat, lng, icon: 'pickup'|'dest'|'bike'|'car'|'me'|'merchant' }]
 * route: [{lat,lng}, ...]  fit: points to keep in view (defaults to markers)
 */
export const toPoints = (geom) => (Array.isArray(geom) && geom.length > 1 ? geom.map(([lat, lng]) => ({ lat, lng })) : null);

export default function MapView({ markers = [], route, fit, fitKey, onClick, height = 260, padding = 50, className = '', zoom = 14 }) {
  const valid = markers.filter((m) => Number.isFinite(m?.lat) && Number.isFinite(m?.lng));
  const center = valid[0] || JAKARTA;
  const fitPoints = useMemo(() => (fit || valid).filter((p) => p && Number.isFinite(p.lat)), [fit, valid]);
  return (
    <div className={`map-wrap ${className}`} style={{ height }}>
      <MapContainer center={[center.lat, center.lng]} zoom={zoom} zoomControl={false} attributionControl style={{ height: '100%', width: '100%' }}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" maxZoom={19} />
        {route && route.length > 1 && <Polyline positions={route.map((p) => [p.lat, p.lng])} pathOptions={{ color: '#00A82D', weight: 5, opacity: 0.85 }} />}
        {valid.map((m) => <Marker key={m.id} position={[m.lat, m.lng]} icon={ICONS[m.icon] || ICONS.pickup} />)}
        <Fit points={fitPoints} padding={padding} fitKey={fitKey} />
        <Clicks onClick={onClick} />
        <Resize />
      </MapContainer>
    </div>
  );
}
