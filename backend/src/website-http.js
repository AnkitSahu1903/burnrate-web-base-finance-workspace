import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assetUrl, inWindow, publicPages, publicPagePath } from '../../shared/cms.js';
import { siteForVisitors } from './site-content.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const paths = publicPages.map(({ path }) => path);
const safeMarketing = (path) => path === '/privacy' || paths.includes(path) || /^\/(?:p|legal)\/[a-z0-9-]{1,80}$/.test(path);

export async function sitemap(_req, res, origin) {
  const { cms } = await siteForVisitors();
  const included = cms.pages.filter(({ sitemap, indexed }) => sitemap && indexed).map(publicPagePath);
  const all = [...new Set([...included, ...cms.legal.map(({ id }) => `/legal/${id}`)])];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${all.map((path) =>
    `<url><loc>${escape(new URL(path, origin).href)}</loc></url>`).join('')}</urlset>`);
}

export async function respondToWebsite(req, res, root, origin) {
  const path = req.path.replace(/\/+$/, '') || '/';
  const preview = req.query.cmsPreview === '1';
  if (preview && safeMarketing(path)) {
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' });
    return res.sendFile('index.html', { root });
  }
  let site;
  try { site = await siteForVisitors(); } catch { return res.sendFile('index.html', { root }); }
  const { cms } = site;
  const redirect = cms.technical.redirects.find((item) => item.from === path);
  if (redirect) return res.redirect(redirect.permanent ? 301 : 302, redirect.to);
  if (!safeMarketing(path)) return res.status(['/checkout', '/payment'].includes(path) ? 200 : 404).sendFile('index.html', { root });
  const page = path === '/privacy' ? { title: 'Privacy policy' } : cms.pages.find((item) => publicPagePath(item) === path);
  const doc = path.startsWith('/legal/') && cms.legal.find(({ id }) => `/legal/${id}` === path);
  const maintenance = cms.technical.maintenance && inWindow(cms.technical) && path !== '/' && !doc;
  if (!page && !doc) res.status(404);
  if (maintenance) res.status(503).set('Retry-After', '300');
  const title = page?.metaTitle || (page?.title ? `${page.title} | ${cms.branding.name}` : doc?.title ?? cms.branding.name);
  const description = page?.metaDescription || page?.description || cms.branding.tagline;
  const canonical = new URL(page?.canonical || path, origin).href;
  const socialImage = assetUrl(page?.socialImage || cms.branding.socialImage);
  const tags = [
    `<link rel="canonical" href="${escape(canonical)}">`,
    `<meta property="og:title" content="${escape(page?.ogTitle || title)}">`,
    `<meta property="og:description" content="${escape(page?.ogDescription || description)}">`,
    ...(socialImage ? [`<meta property="og:image" content="${escape(new URL(socialImage, origin).href)}">`] : []),
  ];
  if (page?.indexed === false || (!page && !doc)) res.set('X-Robots-Tag', 'noindex, nofollow');
  const html = await readFile(join(root, 'index.html'), 'utf8');
  const replaced = html.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>`)
    .replace(/<meta\s+name="description"[^>]*>/, () => `<meta name="description" content="${escape(description)}">`)
    .replace('</head>', () => `${tags.join('\n')}\n</head>`);
  return res.type('html').send(replaced);
}
