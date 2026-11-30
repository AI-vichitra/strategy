'use client';

import { useCallback, useEffect, useState } from 'react';

export interface BrandMemoryItem {
  id: string;
  brand_config_id: string;
  content: string;
  category: string;
  status: string;
  source: string;
  source_project_id: string | null;
  created_at: string;
  approved_at: string | null;
}

function getApiBase(): string | undefined {
  return process.env.NEXT_PUBLIC_API_URL;
}

function getAuthHeaders(): Record<string, string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function parseJsonOrThrow(res: Response) {
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = typeof body?.detail === 'string' ? body.detail : JSON.stringify(body?.detail ?? body);
    } catch {
      // Response wasn't JSON (e.g. a network-level error page) — fall back to status only.
    }
    throw new Error(detail ? `Request failed (${res.status}): ${detail}` : `Request failed (${res.status})`);
  }
  return res.json();
}

export interface UseBrandMemoryResult {
  items: BrandMemoryItem[];
  loading: boolean;
  error: string | null;
  extracting: boolean;
  actingId: string | null;
  refetch: () => Promise<void>;
  extract: () => Promise<void>;
  approve: (id: string) => Promise<void>;
  reject: (id: string) => Promise<void>;
}

export function useBrandMemory(brandId: string | null): UseBrandMemoryResult {
  const [items, setItems] = useState<BrandMemoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!brandId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${getApiBase()}/api/brands/${brandId}/memory`, {
        headers: getAuthHeaders(),
      });
      const data = await parseJsonOrThrow(res);
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load brand memory');
    } finally {
      setLoading(false);
    }
  }, [brandId]);

  useEffect(() => {
    if (!brandId) return;
    refetch();
  }, [brandId, refetch]);

  const extract = useCallback(async () => {
    if (!brandId) return;
    setExtracting(true);
    setError(null);
    try {
      const res = await fetch(`${getApiBase()}/api/brands/${brandId}/memory/extract`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      await parseJsonOrThrow(res);
      await refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract brand memory');
    } finally {
      setExtracting(false);
    }
  }, [brandId, refetch]);

  const approve = useCallback(async (id: string) => {
    if (!brandId) return;
    setActingId(id);
    setError(null);
    try {
      const res = await fetch(`${getApiBase()}/api/brands/${brandId}/memory/${id}/approve`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      await parseJsonOrThrow(res);
      await refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve item');
    } finally {
      setActingId(null);
    }
  }, [brandId, refetch]);

  const reject = useCallback(async (id: string) => {
    if (!brandId) return;
    setActingId(id);
    setError(null);
    try {
      const res = await fetch(`${getApiBase()}/api/brands/${brandId}/memory/${id}/reject`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      await parseJsonOrThrow(res);
      await refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject item');
    } finally {
      setActingId(null);
    }
  }, [brandId, refetch]);

  return { items, loading, error, extracting, actingId, refetch, extract, approve, reject };
}
