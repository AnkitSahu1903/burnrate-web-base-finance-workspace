import { brandingFonts, defaultCms, designAlign, designElements, designFonts, designMotion, slotsForPage, pageTemplates, featureStatus, homeSections, leadFields, legalKinds, mergeCms, productIcons, publicPages } from '../../shared/cms.js';
import { HttpError, choice, emailAddress, string } from './validation.js';

const bad = (message) => { throw new HttpError(400, message); };
const text = (value, label, length = 160, required = false) => string(value, label, length, required ? 1 : 0);
const list = (value, limit, label) => {
  if (!Array.isArray(value) || value.length > limit) bad(`Use up to ${limit} ${label}.`);
  return value;
};
const identifier = (value, label = 'ID') => {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value)) bad(`Enter a valid ${label} using lowercase letters, numbers, and hyphens.`);
  return value;
};
const unique = (items, property, label) => {
  if (new Set(items.map((item) => item[property])).size !== items.length) bad(`Each ${label} must be unique.`);
  return items;
};
const optionalEmail = (value) => value ? emailAddress(value) : '';
const asset = (value) => {
  if (!value) return '';
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/.test(value)) bad('Choose an uploaded asset.');
  return value;
};
const color = (value) => {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) bad('Enter a six-digit hex colour.');
  return value;
};
const integer = (value, min, max) => {
  if (!Number.isInteger(value) || value < min || value > max) bad(`Enter a whole number from ${min} to ${max}.`);
  return value;
};
export function safeLink(value, { internal = false, required = false } = {}) {
  const target = text(value, 'Link', 380, required);
  if (!target) return target;
  if (/^\/(?!\/)[a-z0-9_./-]*(?:#[a-z0-9._=/-]+)?$/i.test(target) && !/(?:^|\/)\.\.?(?:[\/#]|$)/.test(target) &&
      !/^\/(api|admin)(?:\/|$)/i.test(target)) return target;
  if (!internal) {
    try {
      const url = new URL(target);
      if (url.protocol === 'https:' && !url.username && !url.password && !/[\\\s]/.test(target)) return url.href;
    } catch { /* Invalid navigation targets are handled below. */ }
  }
  return bad('Use a public website path or an HTTPS link.');
}
const timestamp = (value) => {
  if (!value) return '';
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(value) || !Number.isFinite(Date.parse(value))) bad('Enter a valid date and time.');
  return new Date(value).toISOString();
};
const span = (item) => {
  const startsAt = timestamp(item.startsAt);
  const endsAt = timestamp(item.endsAt);
  if (startsAt && endsAt && endsAt <= startsAt) bad('The end time must be after the start time.');
  return { startsAt, endsAt };
};
const relative = (value) => {
  const route = safeLink(value, { internal: true, required: true });
  if (!/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\/?$/.test(route)) bad('Use a public path without a fragment.');
  return route.replace(/\/$/, '');
};

function navigationItems(rows, depth = 0) {
  return list(rows, 20, 'navigation items').map((item) => ({
    label: text(item.label, 'Navigation label', 65, true), href: safeLink(item.href, { required: true }),
    enabled: item.enabled !== false,
    children: depth === 0 ? navigationItems(item.children ?? [], 1) : [],
  }));
}
function luminance(hex) {
  const linear = (component) => component <= .04045 ? component / 12.92 : ((component + .055) / 1.055) ** 2.4;
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => sum + weight * linear(parseInt(hex.slice(1 + 2 * index, 3 + 2 * index), 16) / 255), 0);
}
function contrast(first, second) {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

function visualStyle(item = {}) {
  return {
    align: choice(item.align ?? 'inherit', designAlign, 'alignment'),
    motion: choice(item.motion ?? 'inherit', designMotion, 'animation'),
    font: choice(item.font ?? 'inherit', designFonts, 'element font'),
    size: item.size == null ? null : integer(item.size, 12, 96),
    opacity: item.opacity == null ? null : integer(item.opacity, 0, 100),
    spacing: item.spacing == null ? null : integer(item.spacing, 0, 120),
    color: item.color ? color(item.color) : '', background: item.background ? color(item.background) : '',
  };
}

function canvasTabs(items) {
  const tabs = unique(list(items, 12, 'tabs').map((tab) => ({
    id: identifier(tab.id), label: text(tab.label, 'Tab label', 65, true), body: text(tab.body, 'Tab content', 1800),
  })), 'id', 'tab ID');
  if (!tabs.length) bad('Add at least one tab.');
  return tabs;
}

function canvasTable(item) {
  const columns = list(item.columns, 8, 'table columns').map((column) => text(column, 'Column heading', 65, true));
  if (!columns.length) bad('Add a column to the table.');
  const rows = unique(list(item.rows, 30, 'table rows').map((row) => {
    const cells = list(row.cells, columns.length, 'cells per row');
    if (cells.length !== columns.length) bad('Each row must have a cell for every column.');
    return { id: identifier(row.id), cells: cells.map((cell) => text(cell, 'Table cell', 240)) };
  }), 'id', 'table row ID');
  return { columns, rows };
}

function visualDesign(design, pages, legal) {
  const pageIds = [...pages.map(({ id }) => id), ...legal.map(({ id }) => `legal:${id}`)];
  const page = (value) => choice(value, pageIds, 'element page');
  return {
    blocks: unique(list(design.blocks, 140, 'canvas elements').map((item) => {
      const type = choice(item.type, designElements, 'element type');
      const pageId = page(item.page);
      return {
        id: identifier(item.id), page: pageId, type,
        slot: choice(item.slot, slotsForPage(pageId).map(({ id }) => id), 'element placement'),
        text: text(item.text, 'Element text', 1800, ['heading', 'text', 'button', 'section'].includes(type)),
        description: text(item.description, 'Section description', 1800),
        href: safeLink(item.href, { required: type === 'button' }),
        image: asset(item.image), alt: text(item.alt, 'Image description', 220),
        variant: choice(item.variant ?? 'primary', ['primary', 'secondary', 'link'], 'button appearance'),
        ...(type === 'tabs' && { tabs: canvasTabs(item.tabs) }),
        ...(type === 'table' && canvasTable(item)),
        style: visualStyle(item.style),
      };
    }), 'id', 'element ID'),
    styles: unique(list(design.styles, 800, 'canvas style overrides').map((item) => {
      const pageId = choice(item.page, ['site', ...pageIds], 'style page');
      if (typeof item.target !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,179}$/.test(item.target)) bad('Choose a valid canvas element.');
      return { page: pageId, target: item.target, ...visualStyle(item),
        ...(item.target.startsWith('text.') && item.text != null && { text: text(item.text, 'Element text', 1800) }) };
    }).map((item) => ({ ...item, key: `${item.page}/${item.target}` })), 'key', 'canvas style')
      .map(({ key: _key, ...item }) => item),
  };
}

export function cmsFields(input) {
  const value = mergeCms(input);
  const { branding, home, navigation, products, contact, technical } = value;
  const builtIn = publicPages.map(({ id }) => id);
  const pages = unique(list(value.pages, 65, 'pages').map((page) => {
    const id = identifier(page.id);
    const builtin = builtIn.includes(id);
    const state = choice(page.state, builtin && id === 'home' ? ['published'] : ['draft', 'published', 'archived'], 'page state');
    return {
      id, ...(builtin ? {} : { slug: identifier(page.slug, 'page slug') }), title: text(page.title, 'Page title', 140, true),
      description: text(page.description, 'Page description', 320), body: builtin ? '' : text(page.body, 'Page content', 12_000),
      template: builtin ? 'existing' : choice(page.template ?? 'article', pageTemplates.map(({ id }) => id), 'page template'), state,
      ...span(page), indexed: page.indexed !== false, sitemap: page.sitemap !== false,
      metaTitle: text(page.metaTitle, 'Meta title', 100), metaDescription: text(page.metaDescription, 'Meta description', 250),
      canonical: safeLink(page.canonical), ogTitle: text(page.ogTitle, 'Social title', 120), ogDescription: text(page.ogDescription, 'Social description', 250),
      imageAlt: page.imageAlt == null ? undefined : text(page.imageAlt, 'Header image alternative text', 220),
      videoLabel: text(page.videoLabel, 'Header video label', 140),
      image: asset(page.image), video: asset(page.video), socialImage: asset(page.socialImage),
      cta: text(page.cta, 'Button label', 65), href: safeLink(page.href),
    };
  }), 'id', 'page ID');
  if (builtIn.some((key) => !pages.some(({ id }) => id === key))) bad('Keep every established BurnRate page in the catalogue.');
  unique(pages.filter(({ slug }) => slug), 'slug', 'page slug');

  const colors = Object.fromEntries(['primary', 'accent', 'background', 'ink', 'dark', 'border'].map((key) => [key, color(branding[key])]));
  if (contrast(colors.background, colors.ink) < 4.5 || contrast(colors.primary, '#ffffff') < 4.5 ||
      contrast(colors.dark, '#ffffff') < 4.5 || contrast(colors.dark, colors.accent) < 4.5) {
    bad('Choose colours with sufficient contrast for body text, buttons, and dark sections.');
  }

  const sections = unique(list(home.sections, homeSections.length, 'homepage sections').map((item) => ({
    id: choice(item.id, homeSections.map(({ id }) => id), 'homepage section'), enabled: item.enabled !== false,
  })), 'id', 'homepage section');
  const categories = [...new Set(list(products.categories, 30, 'feature categories').map((item) => text(item, 'Feature category', 60)).filter(Boolean))];
  const enquiryCategories = [...new Set(list(contact.categories, 20, 'enquiry categories').map((item) => text(item, 'Enquiry category', 60)).filter(Boolean))];
  if (!enquiryCategories.length) bad('Set at least one enquiry category.');
  const redirects = unique(list(technical.redirects, 40, 'redirects').map((item) => ({
    from: relative(item.from), to: relative(item.to), permanent: item.permanent === true,
  })), 'from', 'redirect source');
  for (const { from, to } of redirects) {
    if (publicPages.some(({ path }) => path === from) || from === to || redirects.some((entry) => entry.from === to)) {
      bad('Redirects must start at a custom path and end at a different path that does not redirect.');
    }
    if (!publicPages.some(({ path }) => path === to) && !pages.some(({ slug }) => `/p/${slug}` === to)) {
      bad('Redirects must end at an existing public page.');
    }
  }
  const configuredFields = list(contact.fields, leadFields.length, 'contact fields');
  const fields = leadFields.map((initial) => {
    const row = configuredFields.find(({ key }) => key === initial.key) ?? initial;
    const essential = ['name', 'email', 'message'].includes(initial.key);
    return { key: initial.key, label: text(row.label, 'Field label', 55, true), enabled: essential || row.enabled === true,
      required: essential || (row.enabled === true && row.required === true), placeholder: text(row.placeholder, 'Placeholder', 120) };
  });

  if ((branding.font === 'Custom' && !branding.headingFontAsset) || (branding.bodyFont === 'Custom' && !branding.bodyFontAsset)) bad('Choose an uploaded WOFF2 font.');

  const legal = unique(list(value.legal, 30, 'legal documents').map((doc) => ({
    id: identifier(doc.id, 'document slug'), kind: choice(doc.kind, legalKinds, 'document type'),
    title: text(doc.title, 'Document title', 140, true), body: text(doc.body, 'Legal document', 30_000, true),
    state: choice(doc.state, ['draft', 'published', 'archived'], 'document state'),
    ...span(doc), acceptance: doc.acceptance === true, attachment: asset(doc.attachment),
  })), 'id', 'legal document');

  return { pages, legal, design: visualDesign(value.design, pages, legal),
    home: { sections, cta: safeLink(home.cta, { required: true }), secondaryLabel: text(home.secondaryLabel, 'Second button label', 65),
      secondaryHref: safeLink(home.secondaryHref), heroMedia: asset(home.heroMedia), heroVideo: home.heroVideo === true,
      heroAlt: home.heroAlt == null ? undefined : text(home.heroAlt, 'Hero image alternative text', 220),
      heroVideoLabel: text(home.heroVideoLabel, 'Hero video label', 140),
      heroPlacement: choice(home.heroPlacement, ['side', 'background'], 'hero media placement'), badge: text(home.badge, 'Hero announcement', 85),
      variant: choice(home.variant, ['dark', 'light'], 'hero appearance'),
      blocks: unique(list(home.blocks, 24, 'homepage highlights').map((item) => ({
        id: identifier(item.id), type: choice(item.type, ['benefit', 'testimonial', 'partner', 'statistic', 'integration', 'security'], 'highlight type'),
        title: text(item.title, 'Highlight title', 120, true), description: text(item.description, 'Highlight description', 440, true),
        image: asset(item.image), enabled: item.enabled !== false,
      })), 'id', 'homepage highlight') },
    branding: { ...colors, name: text(branding.name, 'Brand name', 50, true), tagline: text(branding.tagline, 'Brand tagline', 220, true),
      radius: integer(branding.radius, 0, 32), spacing: integer(branding.spacing, 8, 48), width: integer(branding.width, 900, 1500),
      font: choice(branding.font, brandingFonts, 'heading font'),
      bodyFont: choice(branding.bodyFont, brandingFonts, 'body font'),
      theme: choice(branding.theme, ['system', 'light', 'dark'], 'website theme'), motion: branding.motion !== false,
      ...Object.fromEntries(['logo', 'darkLogo', 'favicon', 'socialImage', 'headingFontAsset', 'bodyFontAsset'].map((key) => [key, asset(branding[key])])) },
    navigation: { header: navigationItems(navigation.header), footer: navigationItems(navigation.footer),
      login: text(navigation.login, 'Sign-in label', 40, true), signup: text(navigation.signup, 'Signup label', 40, true),
      sticky: navigation.sticky !== false, footerTitle: text(navigation.footerTitle, 'Footer heading', 85, true),
      footerLayout: choice(navigation.footerLayout, ['columns', 'stacked'], 'footer layout'),
      footerChart: navigation.footerChart !== false,
      copyright: text(navigation.copyright, 'Copyright name', 80, true) },
    products: { categories, items: unique(list(products.items, 70, 'public features').map((item) => ({
      id: identifier(item.id), title: text(item.title, 'Feature name', 100, true), description: text(item.description, 'Feature description', 480, true),
      category: choice(item.category, categories, 'feature category'), icon: choice(item.icon, productIcons, 'feature icon'),
      status: choice(item.status, featureStatus, 'feature status'), image: asset(item.image),
      plans: [...new Set(list(item.plans ?? [], 3, 'associated plans').map((id) => choice(id, ['starter', 'growth', 'team'], 'plan')))],
      highlight: item.highlight === true, benefit: text(item.benefit, 'Feature benefits', 360),
    })), 'id', 'public feature') },
    announcements: unique(list(value.announcements, 40, 'announcements').map((item) => ({
      id: identifier(item.id), type: choice(item.type, ['bar', 'banner', 'popup'], 'announcement format'),
      title: text(item.title, 'Announcement title', 100, true), message: text(item.message, 'Announcement message', 360, true),
      cta: text(item.cta, 'Button label', 65), href: safeLink(item.href),
      image: asset(item.image), target: choice(item.target, ['all', 'home', 'pricing', 'features', 'contact', 'faq', 'calculator'], 'display target'),
      promo: text(item.promo, 'Linked promo code', 32).toUpperCase(), enabled: item.enabled === true, dismissible: item.dismissible !== false,
      priority: integer(item.priority ?? 0, 0, 100), delay: integer(item.delay ?? 0, 0, 60),
      audience: choice(item.audience ?? 'all', ['all', 'new', 'returning', 'signed-in'], 'audience'), ...span(item),
    })), 'id', 'announcement'),
    contact: { enabled: contact.enabled !== false, fields,
      categories: enquiryCategories,
      consent: text(contact.consent, 'Contact consent text', 380, true), success: text(contact.success, 'Submission confirmation', 300, true),
      instructions: text(contact.instructions, 'Contact instructions', 350), supportEmail: optionalEmail(contact.supportEmail),
      businessPhone: text(contact.businessPhone, 'Business phone', 42), address: text(contact.address, 'Office address', 240),
      hours: text(contact.hours, 'Business hours', 110), acknowledge: contact.acknowledge === true, notifyEmail: optionalEmail(contact.notifyEmail),
    },
    technical: { maintenance: technical.maintenance === true, message: text(technical.message, 'Maintenance message', 380, true),
      ...span(technical), registration: technical.registration !== false,
      registrationMessage: text(technical.registrationMessage, 'Registration message', 240, true),
      analytics: technical.analytics !== false, consentMessage: text(technical.consentMessage, 'Analytics consent prompt', 260, true),
      missing: text(technical.missing, 'Unavailable page message', 240, true),
      timezone: choice(technical.timezone, ['Asia/Kolkata', 'UTC', 'Europe/London', 'America/New_York', 'Asia/Singapore'], 'reporting time zone'), redirects },
  };
}

export function assetRefs(cms) {
  return [...new Set([
    ...['logo', 'darkLogo', 'favicon', 'socialImage', 'headingFontAsset', 'bodyFontAsset'].map((key) => cms.branding[key]), cms.home.heroMedia,
    ...(cms.design?.blocks ?? []).map(({ image }) => image),
    ...cms.home.blocks.map(({ image }) => image), ...cms.pages.flatMap(({ image, video, socialImage }) => [image, video, socialImage]),
    ...cms.products.items.map(({ image }) => image), ...cms.announcements.map(({ image }) => image), ...cms.legal.map(({ attachment }) => attachment),
  ].filter(Boolean))];
}
