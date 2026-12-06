import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession, useLoad, useSocketEvent } from '../lib/session.jsx';
import { rupiah, statusLabel, fmtDate, SERVICE_UI, ACTIVE } from '../lib/format.js';
import { Header, Spinner, Empty, ErrorBox } from '../components/ui.jsx';
import { BottomNav } from './CustomerApp.jsx';

export default function Orders() {
  const { api } = useSession();
  const [tab, setTab] = useState('active');
  const list = useLoad(() => api.get(`/orders?scope=${tab}`), [tab]);
  useSocketEvent('order:update', () => list.reload());
  return (
    <div className="page with-nav">
      <Header title="Pesanan" back={false} />
      <div className="tabs">
        <button className={tab === 'active' ? 'on' : ''} onClick={() => setTab('active')}>Dalam Proses</button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>Riwayat</button>
      </div>
      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data ? <Spinner /> : (list.data || []).map((o) => (
        <Link key={o.id} to={`/order/${o.id}`} className="order-row">
          <span className="service-icon sm" style={{ background: SERVICE_UI[o.service]?.bg }}>{SERVICE_UI[o.service]?.icon}</span>
          <span className="grow">
            <b>{o.serviceName}</b>
            <small className="muted ellipsis">{o.destination?.name || o.items[0]?.name}</small>
            <small className="muted">{fmtDate(o.createdAt)}</small>
          </span>
          <span className="right">
            <b>{rupiah(o.total)}</b>
            <small className={`tag ${o.status === 'completed' ? 'green' : ACTIVE.includes(o.status) ? 'blue' : 'red'}`}>{statusLabel(o)}</small>
          </span>
        </Link>
      ))}
      {list.data?.length === 0 && <Empty icon="🧾" title={tab === 'active' ? 'Tidak ada pesanan aktif' : 'Belum ada riwayat'} text="Yuk mulai pesan dari Beranda." />}
      <BottomNav />
    </div>
  );
}
