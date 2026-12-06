// Preview traffic uses the separate BurnRate Staging project.
const project = process.env.VERCEL_ENV === 'production'
  ? 'ynjkzoyfbbpjykurfufe'
  : 'idgltuhoheuxnbbynkbp';
const backend = `https://${project}.supabase.co/functions/v1/burnrate-web-api`;

const security = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Content-Security-Policy', value: [
    "default-src 'self'",
    "script-src 'self' https://checkout.razorpay.com https://sdk.cashfree.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://*.razorpay.com https://*.cashfree.com",
    "frame-src 'self' https://checkout.razorpay.com https://api.razorpay.com https://*.cashfree.com",
    "worker-src 'self' blob:",
    "form-action 'self' https://api.razorpay.com https://checkout.razorpay.com https://payments.cashfree.com https://sandbox.cashfree.com",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join('; ') },
];

export const config = {
  framework: 'vite',
  buildCommand: 'npm run build',
  outputDirectory: 'frontend/dist',
  rewrites: [
    { source: '/api/:path*', destination: `${backend}/api/:path*` },
    { source: '/sitemap.xml', destination: `${backend}/api/website/sitemap` },
    { source: '/(.*)', destination: '/index.html' },
  ],
  headers: [
    { source: '/((?!api(?:/|$)).*)', headers: security },
    { source: '/admin/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
  ],
};
