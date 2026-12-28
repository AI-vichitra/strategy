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

export type HistoryChat = { id: string; title: string };
export type ChatActivity = HistoryChat & { state: 'running' | 'saved' | 'discarded'; visible: boolean };

// Keep a completed row visible until the existing project refresh replaces it.
export function trackChat(chat: HistoryChat, visible: boolean) {
  const publish = (state: ChatActivity['state']) =>
    window.dispatchEvent(new CustomEvent<ChatActivity>('chatActivity', { detail: { ...chat, state, visible } }));
  publish('running');
  let ended = false;
  return (saved = false) => {
    if (ended) return;
    ended = true;
    publish(saved ? 'saved' : 'discarded');
  };
}

export function historyRows(projects: (HistoryChat & { created_at?: string; messages?: unknown[] })[], active: HistoryChat[]) {
  const rows = new Map<string, HistoryChat>(active.map(chat => [chat.id, chat]));
  const saved = projects.filter(p => p.messages?.length)
    .sort((a, b) => Date.parse(b.created_at || '') - Date.parse(a.created_at || ''));
  for (const chat of saved) rows.set(chat.id, chat);
  return [...rows.values()];
}

export function renameChat<T extends HistoryChat>(chats: T[], id: string, title: string): T[] {
  return chats.map(chat => chat.id === id ? { ...chat, title } : chat);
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

// A brand can have multiple conversations, or none yet. A brand ID is
// never a conversation ID.
export function brandChoices(
  brands: { id: string; brand_name: string; created_at?: string }[],
  projects: { id: string; brand_config_id?: string; title: string; created_at?: string }[],
) {
  const choices = new Map<string, { brandId: string; title: string; chatId?: string; date?: string }>();
  for (const brand of brands) {
    if (brand.id) choices.set(brand.id, {
      brandId: brand.id, title: brand.brand_name, date: brand.created_at,
    });
  }
  for (const project of projects) {
    const id = project.brand_config_id;
    if (!id) continue;
    const choice = choices.get(id);
    if (choice?.chatId) continue;
    choices.set(id, {
      brandId: id, title: choice?.title || project.title || 'Brand Project',
      chatId: project.id, date: choice?.date || project.created_at,
    });
  }
  return Array.from(choices.values());
}

export function resolveDraftBrand(choices: ReturnType<typeof brandChoices>, selectedId?: string) {
  if (selectedId) return choices.find(item => item.brandId === selectedId);
  return choices.length === 1 ? choices[0] : undefined;
}

export async function loadProfile() {
  return (await read('/api/auth/me'))?.data as {
    id: string; email: string; role?: string; full_name?: string | null; avatar_url?: string | null;
  } | null | undefined;
}
