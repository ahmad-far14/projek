import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { createApi } from './api.js';
import { applySettings } from './theme.js';
import { disablePushForUser } from './push.js';

const SessionCtx = createContext(null);
const ToastCtx = createContext(() => {});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const show = useCallback((message, type = 'info') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.type}`}>{t.message}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function SessionProvider({ ns, children }) {
  const api = useMemo(() => createApi(ns), [ns]);
  const [token, setTokenState] = useState(api.token);
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!api.token);
  const [socket, setSocket] = useState(null);
  const toast = useToast();

  const login = useCallback((t, u) => { api.setToken(t); setTokenState(t); setUser(u); setReady(true); }, [api]);
  // Stop this device getting the old account's notifications, then sign out.
  const logout = useCallback(() => disablePushForUser(api).finally(() => { api.setToken(null); setTokenState(null); setUser(null); }), [api]);
  const refreshUser = useCallback(async () => {
    const { user: u } = await api.get('/auth/me');
    setUser(u);
    return u;
  }, [api]);

  useEffect(() => {
    const h = () => { setTokenState(null); setUser(null); };
    window.addEventListener(`projek:${ns}:logout`, h);
    return () => window.removeEventListener(`projek:${ns}:logout`, h);
  }, [ns]);

  useEffect(() => {
    if (!token) { setReady(true); return; }
    let alive = true;
    api.get('/auth/me').then(({ user: u }) => alive && setUser(u)).catch(() => {}).finally(() => alive && setReady(true));
    const s = io({ auth: { token }, transports: ['websocket', 'polling'] });
    s.on('toast', (d) => toast(d.message));
    s.on('settings:update', applySettings); // root changed the theme/branding: apply live
    setSocket(s);
    return () => { alive = false; s.close(); setSocket(null); };
  }, [token, api, toast]);

  const value = useMemo(() => ({ ns, api, token, user, setUser, ready, socket, login, logout, refreshUser }),
    [ns, api, token, user, ready, socket, login, logout, refreshUser]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export const useSession = () => useContext(SessionCtx);

/** Subscribe to a socket event for the lifetime of the component. */
export function useSocketEvent(event, handler) {
  const { socket } = useSession();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!socket) return;
    const h = (d) => ref.current(d);
    socket.on(event, h);
    return () => socket.off(event, h);
  }, [socket, event]);
}

/** Small data-loading hook: { data, error, loading, reload, setData } */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    return Promise.resolve(fnRef.current())
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => setState({ data: null, error, loading: false }));
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, deps);
  const setData = useCallback((d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })), []);
  return { ...state, reload, setData };
}
