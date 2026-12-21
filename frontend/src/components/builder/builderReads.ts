type Path = '/api/projects/' | '/api/brands/' | '/api/auth/me' | '/api/chat/providers';
export type ProviderInfo = {
  providers: { id: string; display_name: string; configured: boolean; model: string }[];
  mode: string;
  advanced_pin: string | null;
  default_provider: string | null;
};
type Result = { status: number; data: unknown };
type Entry = { promise: Promise<Result>; expires: number };

const cache = new Map<Path, Entry>();
const ttlMs = 5000;
let session: string | null = null;
let listVersion = 0;

export function invalidateLists() {
  listVersion++;
  cache.delete('/api/projects/');
  cache.delete('/api/brands/');
}

export function invalidateProfile() {
  cache.delete('/api/auth/me');
}

export function notifyProjectChanged(
  detail: { projectId: string | null; title?: string; brand_config_id?: string | null; listOnly?: boolean },
  { refresh = true } = {},
) {
  if (refresh) invalidateLists();
  window.dispatchEvent(new CustomEvent('projectChanged', { detail }));
}

async function read(path: Path) {
  const token = localStorage.getItem('access_token');
  if (token !== session) {
    listVersion++;
    cache.clear();
    session = token;
  }
  if (!token && path !== '/api/chat/providers') return null;

  let entry = cache.get(path);
  if (!entry || entry.expires <= Date.now()) {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    const promise = fetch(`${apiBase}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).then(async res => ({
      status: res.status,
      data: res.ok ? await res.json() : null,
    }));
    // Even a slow request stays shared until the body has been parsed.
    entry = { promise, expires: Infinity };
    cache.set(path, entry);
    const current = entry;
    promise.then(
      result => { current.expires = result.data == null ? 0 : Date.now() + ttlMs; },
      () => { current.expires = 0; },
    );
  }
  const result = await entry.promise;
  // A mutation or account switch may have superseded this response.
  return cache.get(path) === entry && token === localStorage.getItem('access_token')
    ? result : null;
}

export async function loadLists() {
  const requests = [read('/api/projects/'), read('/api/brands/')];
  const version = listVersion;
  const [projects, brands] = await Promise.allSettled(requests);
  // One response may already have settled when the other becomes stale.
  if (version !== listVersion || session !== localStorage.getItem('access_token')) {
    return { projects: null, brands: null, unauthorized: false };
  }
  const p = projects.status === 'fulfilled' ? projects.value : null;
  const b = brands.status === 'fulfilled' ? brands.value : null;
  return {
    projects: Array.isArray(p?.data) ? p.data : null,
    brands: Array.isArray(b?.data) ? b.data : null,
    unauthorized: p?.status === 401 || b?.status === 401,
  };
}

export async function loadProviders() {
  return (await read('/api/chat/providers'))?.data as ProviderInfo | null | undefined;
}

export async function loadProfile() {
  return (await read('/api/auth/me'))?.data as {
    id: string; email: string; role?: string; full_name?: string | null; avatar_url?: string | null;
  } | null | undefined;
}
