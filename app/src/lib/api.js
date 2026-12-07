export function createApi(ns) {
  const key = `projek.${ns}.token`;
  const api = {
    ns,
    get token() { return localStorage.getItem(key); },
    setToken(t) { if (t) localStorage.setItem(key, t); else localStorage.removeItem(key); },
    async req(path, { method = 'GET', body } = {}) {
      let res;
      try {
        res = await fetch('/api' + path, {
          method,
          headers: { 'content-type': 'application/json', ...(api.token ? { authorization: `Bearer ${api.token}` } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch {
        throw new Error('Tidak bisa terhubung ke server. Periksa koneksi internet.');
      }
      let data = null;
      try { data = await res.json(); } catch { /* empty body */ }
      if (res.status === 401 && api.token) {
        api.setToken(null);
        window.dispatchEvent(new Event(`projek:${ns}:logout`));
      }
      if (!res.ok) throw new Error(data?.error || `Gagal (${res.status})`);
      return data;
    },
    get: (p) => api.req(p),
    post: (p, b = {}) => api.req(p, { method: 'POST', body: b }),
    patch: (p, b = {}) => api.req(p, { method: 'PATCH', body: b }),
    put: (p, b = {}) => api.req(p, { method: 'PUT', body: b }),
    del: (p) => api.req(p, { method: 'DELETE' }),
  };
  return api;
}
