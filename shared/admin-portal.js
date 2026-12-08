const adminPortalSlug = '190306$shan&admin@2026';

export const adminPortalPath = `/${adminPortalSlug}`;
export const isLegacyAdminPath = (path) => /^\/admin(?:\/|$)/i.test(path);

export function isAdminPortalPath(path) {
  const [, segment] = path.split('/', 2);
  try {
    return decodeURIComponent(segment) === adminPortalSlug;
  } catch {
    return false;
  }
}

export function withAdminPortalPath(html) {
  const path = adminPortalPath.replaceAll('&', '&amp;');
  return html.replace('<head>', () => `<head>\n    <meta name="burnrate-admin-portal" content="${path}" />`);
}
