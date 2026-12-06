let publicOrigin;

export function setPublicOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') {
    throw new Error('Set the BurnRate public origin to an HTTPS origin.');
  }
  publicOrigin = url.origin;
}

export const configuredPublicOrigin = () => publicOrigin ?? process.env.APP_URL;
