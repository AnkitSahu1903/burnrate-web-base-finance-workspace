import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultCms, publicPages } from '../../shared/cms.js';
import { noIndex, renderSearchPage, sitemapXml, websiteMaintenance, websitePage } from '../../shared/search.js';
import { siteForVisitors } from './site-content.js';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const paths = new Set([...publicPages.map(({ path }) => path), '/privacy']);
const safeMarketing = (path) => paths.has(path) || /^\/(?:p|legal)\/[a-z0-9-]{1,80}$/.test(path);

export async function sitemap(_req, res, origin) {
  res.type('application/xml').send(sitemapXml(await siteForVisitors(), origin));
}

async function respondNotFound(res, root, message) {
  const csp = res.get('Content-Security-Policy');
  if (csp) res.set('Content-Security-Policy', `${csp}; font-src 'self' data:`);
  res.status(404).set({ 'X-Robots-Tag': noIndex, 'Cache-Control': 'no-store' });
  if (!message || message === defaultCms.technical.missing) return res.sendFile('404.html', { root });
  const html = await readFile(join(root, '404.html'), 'utf8');
  return res.type('html').send(html.replace(/<p class="message">[^<]*<\/p>/, () => `<p class="message">${escape(message)}</p>`));
}

export async function respondToWebsite(req, res, root, origin) {
  const path = req.path.replace(/\/+$/, '') || '/';
  const marketing = safeMarketing(path);
  const checkout = path === '/checkout' || path === '/payment';
  const preview = req.query.cmsPreview === '1';
  if (checkout || preview && marketing) {
    res.set({ 'X-Robots-Tag': noIndex, 'Cache-Control': 'private, no-store' });
    return res.sendFile('index.html', { root });
  }
  let site;
  try { site = await siteForVisitors(); } catch {
    if (!marketing) return respondNotFound(res, root);
    res.set('Retry-After', '60').status(503);
    return res.sendFile('index.html', { root });
  }
  const { cms } = site;
  const redirect = cms.technical.redirects.find((item) => item.from === path);
  if (redirect) return res.redirect(redirect.permanent ? 301 : 302, redirect.to);
  const page = marketing && websitePage(site, path);
  if (!page) return respondNotFound(res, root, cms.technical.missing);
  if (websiteMaintenance(site, path)) res.status(503).set({ 'Retry-After': '300', 'Cache-Control': 'no-store' });
  if (page.indexed === false) res.set('X-Robots-Tag', noIndex);
  const shell = await readFile(join(root, 'index.html'), 'utf8');
  const { html, graph } = renderSearchPage(shell, site, path, page, origin);
  const policy = res.get('Content-Security-Policy');
  if (graph && policy) {
    const hash = createHash('sha256').update(graph).digest('base64');
    res.set('Content-Security-Policy', policy.replace(/script-src [^;]+/, (rule) => `${rule} 'sha256-${hash}'`));
  }
  return res.type('html').send(html);
}
