import { useEffect, useState } from 'react';
import { businessDay, moneyFormatter } from '../../shared/finance.js';
import { native, nativeApiOrigin, nativeSession, saveNativeSession } from './native.js';

export function workspaceHeaders() {
  const workspace = new URLSearchParams(window.location.search).get('workspace');
  return workspace ? { 'X-BurnRate-Workspace': workspace } : {};
}

export async function apiResponse(path, { method = 'GET', body, signal } = {}) {
  if (native && !nativeApiOrigin) throw new Error('This app build has no BurnRate API configured.');
  const token = native ? await nativeSession() : undefined;
  const response = await fetch(`${native ? nativeApiOrigin : ''}/api${path}`, {
    method, signal, credentials: native ? 'omit' : 'same-origin',
    ...(native && { redirect: 'error' }),
    headers: { ...workspaceHeaders(), ...(token && { Authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (native && response.ok) {
    const issued = response.headers.get('X-BurnRate-Session');
    if (issued) await saveNativeSession(issued);
    else if (path === '/auth/logout') await saveNativeSession();
  }
  if (native && path === '/auth/me' && response.status === 401 && token && token === await nativeSession()) await saveNativeSession();
  return response;
}

export async function api(path, options) {
  const response = await apiResponse(path, options);
  if (response.status === 204) return;
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The finance API is unavailable. Check that the server and PostgreSQL are running.');
  }
  const data = await response.json();
  if (response.ok) return data;
  if (response.status === 401 && path.startsWith('/admin/') && !['/admin/session', '/admin/preview-session'].includes(path)) {
    window.dispatchEvent(new Event('burnrate-staff-expired'));
  }
  const error = new Error(data.message);
  error.status = response.status;
  error.code = data.code;
  throw error;
}

export function captureProductError(code) {
  void api('/telemetry/client', { method: 'POST', body: { code, version: import.meta.env.VITE_APP_VERSION } }).catch(() => {});
}

const idleRequest = { loading: false, data: null, error: '' };

export function useData(path, version = 0, { keepPreviousData = false } = {}) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ ...idleRequest, path, version, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ ...idleRequest, path, version, error: error.message, status: error.status });
      });
    return () => controller.abort();
  }, [path, version]);

  if (!path) return idleRequest;
  const matchingPath = result?.path === path;
  if (matchingPath && Object.is(result.version, version)) return result;
  return { ...idleRequest, loading: true, data: (matchingPath || keepPreviousData) ? result?.data ?? null : null };
}

export function useLedgerRefresh(enabled) {
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((value) => value + 1);
  useEffect(() => {
    if (!enabled) return;
    const workspace = workspaceHeaders()['X-BurnRate-Workspace'];
    const path = '/api/transactions/changes' + (workspace ? `?${new URLSearchParams({ workspace })}` : '');
    const feed = !native && typeof EventSource === 'function' ? new EventSource(path) : null;
    const refreshVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    feed?.addEventListener('ledger', refresh);
    feed?.addEventListener('open', refresh);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('online', refreshVisible);
    const fallback = setInterval(() => { if (!feed || feed.readyState !== EventSource.OPEN) refreshVisible(); }, 15_000);
    return () => {
      clearInterval(fallback);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('online', refreshVisible);
      feed?.close();
    };
  }, [enabled]);
  return [version, refresh];
}

export function money(value, currency, digits = value % 100 === 0 ? 0 : 2) {
  return moneyFormatter(currency, {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(value / 100);
}

export function shortMoney(value, currency) {
  return moneyFormatter(currency, {
    notation: 'compact', maximumFractionDigits: 1,
  }).format(value / 100);
}

export const signedMoney = (value, currency) => `${value > 0 ? '+' : ''}${money(value === 0 ? 0 : value, currency)}`;

export const cashFlowLabel = (value) => value > 0 ? 'Cash profit' : value < 0 ? 'Cash loss' : 'Break-even';

export function projectedMonthlyCashLabel(value, currency) {
  const measure = value > 0 ? 'cash profit' : value < 0 ? 'net cash burn' : 'cash flow';
  return `${money(Math.abs(value), currency)} projected monthly ${measure}`;
}

export function runwayLabel(forecast) {
  if (forecast.months !== null) return `${forecast.months.toFixed(1)} months`;
  return { 'cash-positive': 'Cash-positive', balanced: 'Break-even', insufficient: 'Insufficient history' }[forecast.status];
}

export function dateLabel(date, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const value = date.length === 7 ? `${date}-01` : date;
  return new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }).format(new Date(value));
}

export const today = (company) => businessDay(company).toISOString().slice(0, 10);
