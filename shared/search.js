import { assetUrl, inWindow, publicPages, publicPagePath } from './cms.js';
import { defaultWebsite, faqItems, productSummary, runwayDefinitions } from './website.js';

export const searchOrigin = 'https://burnrate-web-base-finance-workspace.vercel.app';
export const searchBrand = 'BurnRate';
export const noIndex = 'noindex, nofollow';
export const robotsText = (origin = searchOrigin) => `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;

const descriptions = {
  home: ['Cash Flow, Burn Rate and Runway Software', 'BurnRate is a finance workspace for founders and finance teams. Track cash flow and expenses, reconcile cash balances, and forecast cash runway.'],
  features: ['Cash Flow and Runway Tracking Features', 'Explore how BurnRate tracks cash flow and operating expenses, reconciles cash balances, forecasts runway, and exports finance reports.'],
  calculator: ['Cash Runway Calculator', 'Calculate cash runway in months and monthly net burn from your cash balance, operating income, and expenses. Enter amounts in Indian rupees.'],
  pricing: ['Plans and Pricing', 'Compare BurnRate plans for cash flow tracking, monthly burn, and runway forecasting. Review features and prices in Indian rupees.'],
  faq: ['Cash Flow and Runway FAQ', 'Get answers about BurnRate, including how the finance workspace estimates runway, treats funding, imports transactions, and produces reports.'],
  contact: ['Contact and Support', 'Contact BurnRate to ask about cash flow and runway features, get help with your workspace, or share product feedback.'],
  privacy: ['Privacy Policy', 'Read how BurnRate handles information across its website and mobile apps, and how to request account access, correction, or deletion.'],
};
const privacy = { id: 'privacy', title: 'BurnRate Privacy Policy' };
const verificationTag = 'HCXcsxYZ7wHNJgYJIgFmfIwZXE1I25id6lWV_d_S2kY';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const absolute = (value, origin) => new URL(value, origin).href;

export function websitePage(site, path) {
  if (path === '/privacy') return privacy;
  return site.cms.pages.find((page) => publicPagePath(page) === path) ??
    site.cms.legal.find(({ id }) => `/legal/${id}` === path);
}

export function websiteMaintenance(site, path) {
  const { technical } = site.cms;
  return technical.maintenance && inWindow(technical) && !path.startsWith('/legal/') && path !== '/privacy';
}

function canonicalUrl(path, page, origin) {
  const preferred = path === '/' ? path : page.canonical || path;
  try {
    const url = new URL(preferred, origin);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === origin)) {
      url.hash = '';
      return url.href;
    }
  } catch { /* A stale CMS value should not prevent the page from rendering. */ }
  return absolute(path, origin);
}

export function pageMetadata(path, page, branding, origin = searchOrigin) {
  const key = publicPages.find((entry) => entry.path === path)?.id ?? (path === '/privacy' ? 'privacy' : '');
  const [topic, summary] = descriptions[key] ?? [page.title, page.description || branding.tagline];
  const defaultTitle = path === '/' ? `${searchBrand} | ${topic}` : `${topic} | ${searchBrand}`;
  const title = page.metaTitle || defaultTitle;
  const description = page.metaDescription || summary;
  const image = assetUrl(page.socialImage || branding.socialImage) || '/burnrate-icon-512.png';
  return { title, description, canonical: canonicalUrl(path, page, origin), image: absolute(image, origin),
    ogTitle: page.ogTitle || title, ogDescription: page.ogDescription || description };
}

export function sitemapXml(site, origin = searchOrigin) {
  const { cms } = site;
  const urls = [...cms.pages, ...cms.legal, privacy].flatMap((page) => {
    const path = page === privacy ? '/privacy' : cms.legal.includes(page) ? `/legal/${page.id}` : publicPagePath(page);
    const url = absolute(path, origin);
    if (page.indexed === false || page.sitemap === false || canonicalUrl(path, page, origin) !== url ||
        cms.technical.redirects.some(({ from }) => from === path)) return [];
    return [url];
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    [...new Set(urls)].map((url) => `  <url><loc>${escape(url)}</loc></url>`).join('\n') + '\n</urlset>\n';
}

export function renderSearchPage(html, site, path, page, origin = searchOrigin) {
  const meta = pageMetadata(path, page, site.cms.branding, origin);
  const graph = path === '/' ? JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${meta.canonical}#website`, name: searchBrand, url: meta.canonical, inLanguage: 'en' },
      { '@type': 'SoftwareApplication', '@id': `${meta.canonical}#software`, name: searchBrand, url: meta.canonical,
        description: descriptions.home[1], applicationCategory: 'FinanceApplication', operatingSystem: 'Web browser',
        image: meta.image, mainEntityOfPage: meta.canonical },
    ],
  }).replaceAll('<', '\\u003c') : '';
  const tag = (key, name, content) => `<meta ${key}="${name}" content="${escape(content)}">`;
  const tags = [
    `<link rel="canonical" href="${escape(meta.canonical)}">`,
    ...Object.entries({ type: 'website', site_name: searchBrand, title: meta.ogTitle,
      description: meta.ogDescription, url: meta.canonical, image: meta.image, 'image:alt': 'BurnRate logo' })
      .map(([name, content]) => tag('property', `og:${name}`, content)),
    ...Object.entries({ card: 'summary', title: meta.ogTitle, description: meta.ogDescription, image: meta.image,
      'image:alt': 'BurnRate logo' }).map(([name, content]) => tag('name', `twitter:${name}`, content)),
    ...(path === '/' && origin === searchOrigin ? [tag('name', 'google-site-verification', verificationTag)] : []),
    ...(graph ? [`<script type="application/ld+json">${graph}</script>`] : []),
  ];
  const key = publicPages.find((entry) => entry.path === path)?.id;
  const content = { ...defaultWebsite.content[key], ...site.content?.[key] };
  const heading = [content.title || page.title, content.accent].filter(Boolean).join(' ');
  const intro = content.description || page.description || meta.description;
  const summary = key === 'home' ? `<p>${escape(productSummary)}</p>` : '';
  const definitions = key === 'calculator' ? `<dl>${runwayDefinitions.map(([term, definition]) =>
    `<dt>${escape(term)}</dt><dd>${escape(definition)}</dd>`).join('')}</dl>` : '';
  const paragraphs = page.body ? page.body.split(/\n\s*\n/).map((text) => `<p>${escape(text)}</p>`).join('') : '';
  const questions = key === 'faq' ? faqItems(content, false).map(([question, answer]) =>
    `<details><summary>${escape(question)}</summary><p>${escape(answer)}</p></details>`).join('') : '';
  const links = publicPages.filter((item) => item.path !== path && websitePage(site, item.path))
    .map(({ path: href, label }) => `<li><a href="${href}">${escape(href === '/' ? searchBrand : label)}</a></li>`).join('');
  const markup = `<main class="landing-wrap cms-document"><h1>${escape(heading)}</h1><p>${escape(intro)}</p>${summary}${definitions}${questions}${paragraphs}` +
    `<nav aria-label="Product navigation"><ul>${links}${path === '/privacy' ? '' : '<li><a href="/privacy">Privacy policy</a></li>'}</ul></nav></main>`;
  return {
    graph,
    html: html.replace(/<title>[^<]*<\/title>/, () => `<title>${escape(meta.title)}</title>`)
      .replace(/<meta\s+name="description"[^>]*>/, () => tag('name', 'description', meta.description))
      .replace('</head>', () => `${tags.join('\n')}\n</head>`)
      .replace('<div id="root"></div>', () => `<div id="root">${markup}</div>`),
  };
}
