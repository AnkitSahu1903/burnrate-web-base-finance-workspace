import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api.js';

const AdminData = createContext(null);
const freshness = 20_000;
const cacheSize = 32;

function createCache() {
  const entries = new Map();
  const inFlight = new Set();
  function load(path) {
    const existing = entries.get(path);
    if (existing?.request) return existing.request;
    if (existing && existing.expires > Date.now()) return Promise.resolve(existing.data);
    const entry = { data: existing?.data };
    entries.delete(path);
    entries.set(path, entry);
    if (entries.size > cacheSize) entries.delete(entries.keys().next().value);
    const controller = new AbortController();
    inFlight.add(controller);
    entry.request = api(path, { signal: controller.signal }).then((data) => {
      entry.data = data;
      entry.expires = Date.now() + freshness;
      return data;
    }).finally(() => { entry.request = undefined; inFlight.delete(controller); });
    return entry.request;
  }
  return {
    load,
    peek: (path) => {
      const entry = entries.get(path);
      return entry?.expires > Date.now() ? entry.data : null;
    },
    invalidate: (path) => { if (path) entries.delete(path); else entries.clear(); },
    dispose: () => { entries.clear(); for (const request of inFlight) request.abort(); },
  };
}

export function AdminDataProvider({ children }) {
  const [cache] = useState(createCache);
  useEffect(() => cache.dispose, [cache]);
  return <AdminData.Provider value={cache}>{children}</AdminData.Provider>;
}

export function useAdminCache() {
  return useContext(AdminData);
}

export function useAdminData(path, revision, { keepPreviousData = false } = {}) {
  const cache = useAdminCache();
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!path) return;
    let active = true;
    setState((previous) => ({ path, data: cache.peek(path) ?? (keepPreviousData || previous?.path === path ? previous?.data ?? null : null), loading: true, error: '' }));
    cache.load(path).then((data) => {
      if (active) setState({ path, data, loading: false, error: '' });
    }).catch((failure) => {
      if (active) setState({ path, data: null, loading: false, error: failure.message, status: failure.status });
    });
    return () => { active = false; };
  }, [cache, keepPreviousData, path, revision]);
  if (path && state?.path === path) return state;
  return { data: path ? cache.peek(path) ?? (keepPreviousData ? state?.data : null) : null, loading: Boolean(path), error: '' };
}
