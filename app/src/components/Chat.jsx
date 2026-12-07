import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import Icon from './Icon.jsx';
import { Header, Spinner, ErrorBox, Avatar } from './ui.jsx';
import { useSession, useSocketEvent, useLoad, useToast } from '../lib/session.jsx';
import { fmtTime, ACTIVE } from '../lib/format.js';

const QUICK = {
  customer: ['Saya sudah di titik jemput', 'Ditunggu ya, Pak', 'Tolong hubungi saya kalau sudah sampai', 'Terima kasih!'],
  driver: ['Saya sudah di lokasi', 'Mohon ditunggu, sedang menuju', 'Macet sedikit, segera sampai', 'Pesanan sedang disiapkan'],
};

export default function Chat() {
  const { id } = useParams();
  const { api, user } = useSession();
  const toast = useToast();
  const order = useLoad(() => api.get(`/orders/${id}`), [id]);
  const msgs = useLoad(() => api.get(`/orders/${id}/messages`), [id]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  useSocketEvent('chat:message', (m) => {
    if (m.orderId === Number(id)) msgs.setData((list) => (list?.some((x) => x.id === m.id) ? list : [...(list || []), m]));
  });
  useSocketEvent('order:update', (o) => { if (o.id === Number(id)) order.setData(o); });
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs.data]);

  const send = async (body) => {
    const b = (body ?? text).trim();
    if (!b) return;
    setSending(true);
    try {
      const m = await api.post(`/orders/${id}/messages`, { body: b });
      msgs.setData((list) => (list?.some((x) => x.id === m.id) ? list : [...(list || []), m]));
      setText('');
    } catch (e) { toast(e.message, 'error'); } finally { setSending(false); }
  };

  const o = order.data;
  const other = o ? (user?.role === 'driver' ? o.customer : o.driver) : null;
  const canChat = o && ACTIVE.includes(o.status) && o.status !== 'searching';
  return (
    <div className="page chat-page">
      <Header title={other ? other.name : 'Chat'} right={other?.phone && <a className="icon-btn" href={`tel:${other.phone}`} aria-label="Telepon"><Icon name="phone" /></a>} />
      <ErrorBox error={order.error || msgs.error} />
      <div className="chat-list">
        {msgs.loading && !msgs.data ? <Spinner /> : (msgs.data || []).map((m) => (
          <div key={m.id} className={`bubble ${m.senderId === user?.id ? 'me' : 'them'}`}>
            {m.senderId !== user?.id && <Avatar name={other?.name} size={28} />}
            <div><p>{m.body}</p><small>{fmtTime(m.createdAt)}</small></div>
          </div>
        ))}
        {msgs.data?.length === 0 && <p className="muted center pad">Belum ada pesan. Mulai obrolan dengan {user?.role === 'driver' ? 'pelanggan' : 'driver'}.</p>}
        <div ref={endRef} />
      </div>
      {canChat ? (
        <div className="chat-input-wrap">
          <div className="quick-replies">{QUICK[user?.role === 'driver' ? 'driver' : 'customer'].map((q) => <button key={q} className="chip" onClick={() => send(q)}>{q}</button>)}</div>
          <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Tulis pesan…" maxLength={500} />
            <button className="send-btn" disabled={sending || !text.trim()} aria-label="Kirim"><Icon name="send" size={20} /></button>
          </form>
        </div>
      ) : o && <p className="muted center pad">Chat ditutup karena pesanan sudah {o.status === 'completed' ? 'selesai' : 'tidak aktif'}.</p>}
    </div>
  );
}
