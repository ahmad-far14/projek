import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import MapView, { JAKARTA } from './MapView.jsx';
import { Button, Sheet } from './ui.jsx';
import { useSession, useToast } from '../lib/session.jsx';

const RECENT = 'projek.recentPlaces';
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch { return []; } };
function remember(p) {
  const list = [p, ...recent().filter((x) => x.name !== p.name)].slice(0, 5);
  localStorage.setItem(RECENT, JSON.stringify(list));
}

export default function PlacePicker({ open, onClose, onSelect, title = 'Pilih lokasi', near }) {
  const { api } = useSession();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [mode, setMode] = useState('list');
  const [mapPoint, setMapPoint] = useState(null);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => api.get(`/places?q=${encodeURIComponent(q)}`).then(setResults).catch(() => setResults([])), 200);
    return () => clearTimeout(t);
  }, [q, open, api]);

  useEffect(() => { if (open) { setMode('list'); setQ(''); setMapPoint(null); } }, [open]);

  const choose = (p) => { remember(p); onSelect(p); onClose(); };

  const useMyLocation = () => {
    if (!navigator.geolocation) return toast('Perangkat tidak mendukung GPS', 'error');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); choose({ name: 'Lokasi saat ini', address: `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`, lat: pos.coords.latitude, lng: pos.coords.longitude }); },
      () => { setLocating(false); toast('Tidak bisa mengambil lokasi. Izinkan akses lokasi atau pilih lewat peta.', 'error'); },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const rec = recent();
  return (
    <Sheet open={open} onClose={onClose} title={title} full>
      {mode === 'list' ? (
        <>
          <div className="search-input">
            <Icon name="search" size={18} />
            <input autoFocus placeholder="Cari nama tempat atau alamat" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="quick-actions">
            <button className="chip" onClick={useMyLocation} disabled={locating}><Icon name="locate" size={16} /> {locating ? 'Mencari…' : 'Lokasi saat ini'}</button>
            <button className="chip" onClick={() => setMode('map')}><Icon name="map" size={16} /> Pilih lewat peta</button>
          </div>
          {!q && rec.length > 0 && <p className="section-label">Terakhir dipakai</p>}
          {!q && rec.map((p, i) => <PlaceRow key={'r' + i} p={p} onClick={() => choose(p)} recent />)}
          <p className="section-label">{q ? 'Hasil pencarian' : 'Tempat populer'}</p>
          {results.map((p) => <PlaceRow key={p.id} p={p} onClick={() => choose({ name: p.name, address: p.address, lat: p.lat, lng: p.lng })} />)}
          {q && results.length === 0 && <p className="muted pad">Tidak ditemukan. Coba “Pilih lewat peta”.</p>}
        </>
      ) : (
        <div className="map-pick">
          <p className="muted small">Ketuk peta untuk menentukan titik.</p>
          <MapView height={380} onClick={setMapPoint} markers={mapPoint ? [{ id: 'p', ...mapPoint, icon: 'pickup' }] : []}
            fit={mapPoint ? [mapPoint] : [near || JAKARTA]} />
          <div className="row gap mt">
            <Button variant="ghost" onClick={() => setMode('list')}>Kembali</Button>
            <Button disabled={!mapPoint} onClick={() => choose({ name: 'Titik di peta', address: `${mapPoint.lat.toFixed(5)}, ${mapPoint.lng.toFixed(5)}`, ...mapPoint })}>
              Pilih titik ini
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function PlaceRow({ p, onClick, recent: isRecent }) {
  return (
    <button className="place-row" onClick={onClick}>
      <span className="place-icon">{isRecent ? <Icon name="history" size={18} /> : <Icon name="pin" size={18} />}</span>
      <span className="grow"><b>{p.name}</b><small className="muted">{p.address}</small></span>
    </button>
  );
}
