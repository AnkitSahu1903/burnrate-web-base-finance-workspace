import { readFile } from 'node:fs/promises';
import { next } from '@vercel/functions';
import { publicPagePath } from './shared/cms.js';
import routing from './vercel.json' with { type: 'json' };

const websiteRoutes = routing.rewrites.filter(({ source }) => source === '/api/:path*');
const notFoundPage = new URL('./frontend/public/404.html', import.meta.url);

export default async function proxy(request) {
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method) || url.searchParams.get('cmsPreview') === '1') return next();

  const { destination } = websiteRoutes.find(({ has }) =>
    !has || new RegExp('^' + has[0].value + '$').test(url.hostname));
  let cms;
  try {
    const response = await fetch(destination.replace(':path*', 'website'), {
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!response.ok) return next();
    ({ cms } = await response.json());
  } catch {
    return next();
  }
  if (!Array.isArray(cms?.pages) || !Array.isArray(cms?.legal)) return next();

  const path = url.pathname.replace(/\/+$/, '');
  if (cms.pages.some((page) => publicPagePath(page) === path) || cms.legal.some(({ id }) => '/legal/' + id === path)) return next();

  return new Response(request.method === 'HEAD' ? null : await readFile(notFoundPage, 'utf8'), {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
