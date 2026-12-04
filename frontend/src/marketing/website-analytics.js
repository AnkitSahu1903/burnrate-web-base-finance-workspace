import { useCallback, useEffect, useRef, useState } from 'react';

const consentKey = 'burnrate-web-consent-v1';
const visitorKey = 'burnrate-web-visitor';
const visitKey = 'burnrate-web-visit';
function readPreference() {
  try { return localStorage.getItem(consentKey) ?? ''; } catch { return ''; }
}
function visitorSession() {
  let visitor;
  let visit;
  let returning = false;
  try {
    visitor = localStorage.getItem(visitorKey) || crypto.randomUUID();
    const saved = JSON.parse(sessionStorage.getItem(visitKey) || 'null');
    if (saved?.visit && Date.now() - saved.at < 30 * 60_000) {
      visit = saved.visit;
      returning = saved.returning;
    } else {
      visit = crypto.randomUUID();
      returning = Boolean(localStorage.getItem(visitorKey));
    }
    localStorage.setItem(visitorKey, visitor);
    sessionStorage.setItem(visitKey, JSON.stringify({ visit, returning, at: Date.now() }));
  } catch {
    return null;
  }
  const host = (() => { try { return new URL(document.referrer).hostname; } catch { return ''; } })();
  const campaign = new URLSearchParams(location.search).has('utm_campaign');
  const channel = campaign ? 'Campaign' : !host || host === location.hostname ? 'Direct' :
    /(^|\.)(google|bing|duckduckgo)\./i.test(host) ? 'Search' :
      /(^|\.)(instagram|facebook|linkedin|twitter)\./i.test(host) ? 'Social' : 'Referral';
  return { visitor, visit, returning, channel };
}
export function useWebsiteAnalytics({ enabled, path }) {
  const [preference, setPreference] = useState(readPreference);
  const [returning, setReturning] = useState(false);
  const session = useRef(null);
  const viewed = useRef('');
  const started = useRef(Date.now());
  const updatePreference = (value) => {
    try {
      localStorage.setItem(consentKey, value);
      if (value !== 'allow') {
        localStorage.removeItem(visitorKey);
        sessionStorage.removeItem(visitKey);
      }
    } catch { /* The visitor may disable storage. */ }
    if (value !== 'allow') { session.current = null; viewed.current = ''; setReturning(false); }
    setPreference(value);
  };
  const record = useCallback((type, item, duration) => {
    if (!enabled || preference !== 'allow' || !session.current) return false;
    const device = window.innerWidth < 640 ? 'Mobile' : window.innerWidth < 1000 ? 'Tablet' : 'Desktop';
    const { visitor, visit, channel } = session.current;
    void fetch('/api/website/events', { method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, item, duration, page: path, visitor, visit, channel, device, consent: true }),
    }).catch(() => {});
    return true;
  }, [enabled, path, preference]);
  useEffect(() => {
    if (!enabled || preference !== 'allow') return;
    session.current = visitorSession();
    setReturning(Boolean(session.current?.returning));
    if (viewed.current !== path) {
      if (record('view')) viewed.current = path;
      started.current = Date.now();
    }
    const ended = () => { const seconds = Math.floor((Date.now() - started.current) / 1000); if (seconds > 0) record('engagement', undefined, seconds); };
    window.addEventListener('pagehide', ended);
    return () => window.removeEventListener('pagehide', ended);
  }, [enabled, path, preference, record]);
  return { preference, updatePreference, returning, record };
}
