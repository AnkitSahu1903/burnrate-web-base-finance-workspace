import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { next } from '@vercel/functions';
import { defaultCms, publicPages } from './shared/cms.js';
import { noIndex, renderSearchPage, robotsText, searchOrigin, sitemapXml, websiteMaintenance, websitePage } from './shared/search.js';
import routing from './vercel.json' with { type: 'json' };

const websiteRoutes = routing.rewrites.filter(({ source }) => source === '/api/:path*');
const notFoundPage = new URL('./frontend/public/404.html', import.meta.url);
const defaultSite = { cms: defaultCms };
const productionHostname = new URL(searchOrigin).hostname;
const noStore = { 'Cache-Control': 'private, no-store' };

async function getPublishedSite(hostname) {
  const { destination } = websiteRoutes.find(({ has }) =>
    !has || new RegExp('^' + has[0].value + '$').test(hostname));
  try {
    const response = await fetch(destination.replace(':path*', 'website'), {
      signal: AbortSignal.timeout(3000),
      redirect: 'error',
    });
    if (!response.ok) return null;
    const site = await response.json();
    return Array.isArray(site.cms?.pages) && Array.isArray(site.cms?.legal) ? site : null;
  } catch {
    return null;
  }
}

export default async function proxy(request) {
  if (!['GET', 'HEAD'].includes(request.method)) return next();
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const isProduction = url.hostname === productionHostname;
  const noIndexHeaders = { 'X-Robots-Tag': noIndex, ...noStore };
  const head = request.method === 'HEAD';
  if (path === '/robots.txt') {
    return new Response(head ? null : robotsText(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  if (url.searchParams.get('cmsPreview') === '1') return next({ headers: noIndexHeaders });
  if (path === '/sitemap.xml') {
    const site = await getPublishedSite(url.hostname);
    return site ? new Response(head ? null : sitemapXml(site), {
      headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
    }) : new Response(null, { status: 503, headers: { 'Retry-After': '60', ...noStore } });
  }
  if (path !== url.pathname) {
    url.pathname = path;
    return Response.redirect(url, 308);
  }

  const custom = /^\/(?:p|legal)\//.test(path);
  if (!isProduction && !custom) return next({ headers: noIndexHeaders });

  const published = await getPublishedSite(url.hostname);
  const site = published ?? defaultSite;
  const redirect = site.cms.technical.redirects.find(({ from }) => from === path);
  if (redirect) return Response.redirect(new URL(redirect.to, url.origin), redirect.permanent ? 301 : 302);
  const page = websitePage(site, path);
  if (!page) {
    if (!published && custom) return next({ headers: noIndexHeaders });
    return new Response(head ? null : await readFile(notFoundPage, 'utf8'), {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        ...noIndexHeaders,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; frame-ancestors 'none'",
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  if (!isProduction) return next({ headers: noIndexHeaders });

  try {
    // The Vite output at /index.html carries this deployment's hashed assets.
    const shell = await fetch(new URL('/index.html', url.origin), {
      signal: AbortSignal.timeout(2500), redirect: 'error',
    });
    if (!shell.ok) return next({ headers: noIndexHeaders });

    const { html, graph } = renderSearchPage(await shell.text(), site, path, page);
    const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN' });
    const policy = shell.headers.get('Content-Security-Policy');
    if (policy) {
      const hash = graph && createHash('sha256').update(graph).digest('base64');
      headers.set('Content-Security-Policy', hash ? policy.replace(/script-src [^;]+/, (rule) => `${rule} 'sha256-${hash}'`) : policy);
    }
    if (page.indexed === false || (!published && !publicPages.some((entry) => entry.path === path))) {
      headers.set('X-Robots-Tag', noIndex);
    }
    const maintenance = websiteMaintenance(site, path);
    if (maintenance) {
      headers.set('Retry-After', '300');
      headers.set('Cache-Control', 'no-store');
    }
    return new Response(head ? null : html, { status: maintenance ? 503 : 200, headers });
  } catch {
    return next({ headers: noIndexHeaders });
  }
}
