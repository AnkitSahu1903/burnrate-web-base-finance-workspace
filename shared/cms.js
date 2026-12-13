export const publicPages = [
  ['home', '/', 'Home'], ['features', '/features', 'Features'], ['calculator', '/runway-calculator', 'Runway calculator'],
  ['pricing', '/pricing', 'Pricing'], ['faq', '/faq', 'FAQ'], ['contact', '/contact', 'Contact'],
].map(([id, path, label]) => ({ id, path, label }));

export const homeSections = [
  ['hero', 'Hero'], ['overview', 'Product overview'], ['features', 'Features'], ['calculator', 'Runway calculator'],
  ['faq', 'FAQ'], ['pricing', 'Pricing preview'], ['benefits', 'Highlights and testimonials'], ['signup', 'Final call to action'],
].map(([id, label]) => ({ id, label }));

export const designElements = ['section', 'heading', 'text', 'button', 'image', 'divider', 'spacer', 'tabs', 'table'];
export const pageTemplates = [
  { id: 'article', label: 'Article', description: 'Introduce the topic of this page.', body: 'Write your page content here.' },
  { id: 'campaign', label: 'Campaign', description: 'Explain what visitors can do on this page.', body: 'Describe the offer and why it matters.', cta: 'Contact us', href: '/contact' },
];
export const designMotion = ['inherit', 'none', 'fade', 'rise', 'reveal'];
export const designFonts = ['inherit', 'heading', 'body', 'Manrope', 'Inter', 'System', 'Georgia', 'Monospace'];
export const brandingFonts = ['Manrope', 'Inter', 'System', 'Georgia', 'Monospace', 'Custom'];
export const designAlign = ['inherit', 'start', 'center', 'end'];
export const pageRegions = {
  features: [['feature-grid', 'Feature overview'], ['feature-catalogue', 'Feature catalogue'], ['feature-example', 'Net burn example']],
  calculator: [['calculator', 'Calculator'], ['scenarios', 'Spending scenarios'], ['method', 'Calculation method']],
  pricing: [['pricing-hero', 'Pricing introduction'], ['plans', 'Plan cards'], ['comparison', 'Plan comparison'], ['pricing-faq', 'Pricing FAQ']],
  faq: [['faq', 'Questions and answers']],
  contact: [['contact-hero', 'Contact heading'], ['contact-panel', 'Contact details and form']],
};

export function slotsForPage(page) {
  const sections = page === 'home' ? homeSections.map(({ id, label }) => [id, label]) : pageRegions[page] ?? [];
  return [
    { id: 'start', label: 'Top of page' },
    ...sections.map(([id, label]) => ({ id: `after-${id}`, label: `After ${label.toLowerCase()}` })),
    { id: 'end', label: 'Bottom of page' },
  ];
}

export const featureStatus = ['Available', 'Beta', 'Coming soon', 'Under development', 'Deprecated', 'Hidden'];
export const productIcons = ['chart', 'wallet', 'file', 'team', 'lock', 'link', 'clock'];
export const leadStates = ['new', 'read', 'contacted', 'in progress', 'qualified', 'converted', 'closed', 'spam', 'archived'];
export const leadFields = [
  ['name', 'Full name', true], ['email', 'Email address', true], ['company', 'Company name', false],
  ['phone', 'Phone number', false], ['subject', 'Subject', false], ['message', 'Message', true],
].map(([key, label, required]) => ({ key, label, required, enabled: key !== 'phone', placeholder: '' }));
const publicLeadFields = leadFields.filter(({ required }) => required);

export function publicContactFields(fields) {
  return publicLeadFields.map((field) => {
    const saved = fields.find(({ key }) => key === field.key);
    return saved ? { ...saved, enabled: true, required: true } : field;
  });
}

export const legalKinds = ['Terms and Conditions', 'Privacy Policy', 'Cookie Policy', 'Refund Policy', 'Cancellation Policy',
  'Subscription Terms', 'Acceptable Use Policy', 'Data Retention Policy', 'Security Policy', 'Other disclosure'];
export const defaultCms = {
  pages: publicPages.map(({ id, label }) => ({ id, title: label, indexed: true, sitemap: true, state: 'published' })),
  home: { sections: homeSections.map(({ id }) => ({ id, enabled: true })), cta: '/pricing', secondaryLabel: 'Calculate runway', secondaryHref: '/runway-calculator',
    heroMedia: '', heroPlacement: 'side', badge: 'Cash flow and runway for founders', variant: 'light', blocks: [] },
  branding: { name: 'BurnRate', tagline: 'Track spending, understand your cash position, and plan your runway.',
    primary: '#60409c', accent: '#dfccff', background: '#f6f3ed', ink: '#21182b', dark: '#272146', border: '#d8cedb',
    radius: 12, spacing: 24, width: 1240, font: 'Georgia', bodyFont: 'Inter', theme: 'system', motion: true,
    logo: '', darkLogo: '', favicon: '', socialImage: '', headingFontAsset: '', bodyFontAsset: '' },
  design: { blocks: [], styles: [] },
  navigation: {
    header: publicPages.slice(1).map(({ path, label }) => ({ label, href: path, enabled: true, children: [] })),
    footer: publicPages.slice(1).map(({ path, label }) => ({ label, href: path, enabled: true, children: [] })),
    login: 'Sign in', signup: 'Sign up', sticky: true, footerTitle: 'Explore', footerLayout: 'columns', footerChart: true, copyright: 'BurnRate',
  },
  products: { categories: ['Financial management', 'Reporting and analytics', 'Integrations'], items: [] },
  announcements: [],
  contact: { enabled: true, fields: leadFields, categories: ['Product question', 'Support', 'Billing', 'Partnership', 'Other'],
    consent: 'I agree that BurnRate may use this information to respond to my enquiry.',
    success: 'Thanks for reaching out. The BurnRate team will be in touch shortly to help with your enquiry.', instructions: '', supportEmail: '', businessPhone: '',
    address: '', hours: '', acknowledge: false, notifyEmail: '' },
  legal: [],
  technical: { maintenance: false, message: 'BurnRate is undergoing scheduled website maintenance. Please check back soon.',
    startsAt: '', endsAt: '', registration: true, registrationMessage: 'New registration is temporarily paused.',
    analytics: true, consentMessage: 'Allow optional analytics to help us improve the BurnRate website?',
    missing: 'This page could not be found.', timezone: 'Asia/Kolkata', redirects: [] },
};

export function mergeCms(value = {}) {
  value = value ?? {};
  return Object.fromEntries(Object.entries(defaultCms).map(([key, initial]) => [
    key, Array.isArray(initial) ? value[key] ?? initial : { ...initial, ...(value[key] ?? {}) },
  ]));
}

export function inWindow(item, now = Date.now()) {
  return (!item.startsAt || Date.parse(item.startsAt) <= now) && (!item.endsAt || Date.parse(item.endsAt) > now);
}

export const publicPagePath = (page) => publicPages.find(({ id }) => id === page.id)?.path ?? `/p/${page.slug}`;
export const assetUrl = (id, preview = false) => id ? `/api/${preview ? 'admin/' : ''}website/assets/${id}` : '';
