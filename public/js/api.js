/* api.js — Centralized fetch wrapper */
const API = (() => {
  const BASE = '/api';

  function getToken() {
    return localStorage.getItem('agrosync_token');
  }

  async function request(method, path, body = null, isFormData = false) {
    const headers = {};
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (!isFormData && body) headers['Content-Type'] = 'application/json';

    const opts = { method, headers };
    if (body) opts.body = isFormData ? body : JSON.stringify(body);

    try {
      const res = await fetch(BASE + path, opts);
      if (res.status === 401) {
        // Token expired — force re-login
        App.logout();
        return null;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } catch (err) {
      console.error(`API ${method} ${path}:`, err);
      throw err;
    }
  }

  return {
    get:    (path) => request('GET', path),
    post:   (path, body, isFormData) => request('POST', path, body, isFormData),
    put:    (path, body, isFormData) => request('PUT', path, body, isFormData),
    patch:  (path, body) => request('PATCH', path, body),
    delete: (path) => request('DELETE', path),
  };
})();
