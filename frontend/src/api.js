import { useEffect, useState } from 'react';
import { businessDay, moneyLocale } from '../../shared/finance.js';

export function workspaceHeaders() {
  const workspace = new URLSearchParams(window.location.search).get('workspace');
  return workspace ? { 'X-BurnRate-Workspace': workspace } : {};
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(`/api${path}`, {
    method, signal, credentials: 'same-origin',
    headers: { ...workspaceHeaders(), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return;
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The finance API is unavailable. Check that the server and MongoDB are running.');
  }
  const data = await response.json();
  if (response.ok) return data;
  const error = new Error(data.message);
  error.status = response.status;
  error.code = data.code;
  throw error;
}

export function useData(path, version = 0) {
  const [state, setState] = useState({ loading: Boolean(path), data: null, error: '' });
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setState((previous) => ({ ...previous, loading: true, error: '', status: undefined }));
    api(path, { signal: controller.signal })
      .then((data) => setState({ loading: false, data, error: '' }))
      .catch((error) => {
        if (!controller.signal.aborted) setState({ loading: false, data: null, error: error.message, status: error.status });
      });
    return () => controller.abort();
  }, [path, version]);
  return state;
}

export function money(value, currency = 'USD', digits = value % 100 === 0 ? 0 : 2) {
  return new Intl.NumberFormat(moneyLocale(currency), {
    style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(value / 100);
}

export function shortMoney(value, currency) {
  return new Intl.NumberFormat(moneyLocale(currency), {
    style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1,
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
