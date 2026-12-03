// API client: adds the access token, refreshes it once on 401, and turns errors into ApiError.
const KEY = 'lm.session';

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

export const session = {
  get() {
    try {
      return JSON.parse(localStorage.getItem(KEY)) ?? null;
    } catch {
      return null;
    }
  },
  set(s) {
    localStorage.setItem(KEY, JSON.stringify(s));
    window.dispatchEvent(new Event('lm-session'));
  },
  clear() {
    localStorage.removeItem(KEY);
    window.dispatchEvent(new Event('lm-session'));
  },
};

let refreshing = null;
async function refresh() {
  const s = session.get();
  if (!s?.refresh_token) throw new ApiError(401, { error: { message: 'Signed out' } });
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) {
          session.clear();
          throw new ApiError(r.status, body);
        }
        session.set({ ...s, access_token: body.access_token, refresh_token: body.refresh_token });
        return body.access_token;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

export async function api(
  path,
  { method = 'GET', body, headers = {}, raw = false, retry = true } = {},
) {
  const s = session.get();
  const h = { ...headers };
  if (s?.access_token) h.Authorization = `Bearer ${s.access_token}`;
  let payload = body;
  if (body !== undefined && !(body instanceof Blob) && typeof body !== 'string') {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(`/api${path}`, { method, headers: h, body: payload });
  if (r.status === 401 && retry && s?.refresh_token && !path.startsWith('/auth/')) {
    await refresh();
    return api(path, { method, body, headers, raw, retry: false });
  }
  if (raw) {
    if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => ({})));
    return r;
  }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data);
  return data;
}

export const get = (p) => api(p);
export const post = (p, body) => api(p, { method: 'POST', body: body ?? {} });
export const put = (p, body) => api(p, { method: 'PUT', body });
export const patch = (p, body) => api(p, { method: 'PATCH', body });
export const del = (p) => api(p, { method: 'DELETE' });

/** Build a query string from an object, skipping empty values. */
export function qs(obj) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj ?? {}))
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export async function download(path, filename) {
  const r = await api(path, { raw: true });
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Open an HTML document from the API (labels, invoices) in a new tab. */
export async function openHtml(path) {
  const w = window.open('', '_blank');
  const r = await api(path, { raw: true });
  const blob = new Blob([await r.text()], { type: 'text/html' });
  w.location = URL.createObjectURL(blob);
}
