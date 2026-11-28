import { Capacitor, registerPlugin } from '@capacitor/core';

export const native = Capacitor.isNativePlatform();
export const nativeApiOrigin = typeof __BURNRATE_NATIVE_API_ORIGIN__ === 'string' ? __BURNRATE_NATIVE_API_ORIGIN__ : '';
export const nativeStoreBuild = native && nativeApiOrigin.startsWith('https:');
const secureSession = registerPlugin('BurnRateSession');
const nativeFiles = registerPlugin('BurnRateFiles');
let session;

export function nativeSession() {
  session ??= secureSession.read().then((result) => result?.token || undefined).catch((error) => {
    session = undefined;
    throw error;
  });
  return session;
}

export async function saveNativeSession(token) {
  if (token) await secureSession.write({ token });
  else await secureSession.clear();
  session = Promise.resolve(token);
}

export function nativeLinkHash(value) {
  try {
    const url = new URL(value);
    const link = nativeStoreBuild ? /^#(?:reset|confirm-email)=[a-f0-9]{64}$/ : /^#(?:verify|verify-trial|invite|reset|confirm-email)=[a-f0-9]{64}$/;
    if (url.origin === nativeApiOrigin && url.pathname === '/' && !url.search && link.test(url.hash)) return url.hash;
  } catch { /* Ignore malformed links. */ }
  return '';
}

export async function shareNativeFile(blob, filename) {
  const { Share } = await import('@capacitor/share');
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',', 2)[1]);
    reader.onerror = () => reject(new Error('The file could not be prepared for sharing.'));
    reader.readAsDataURL(blob);
  });
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '') || 'BurnRate-report';
  const { uri } = await nativeFiles.prepare({ name: safeName, data });
  await Share.share({ files: [uri] });
}

export async function openNativeNavigation({ handleLink, handleBack }) {
  const { App } = await import('@capacitor/app');
  const links = await App.addListener('appUrlOpen', ({ url }) => handleLink(url));
  const back = Capacitor.getPlatform() === 'android' ? await App.addListener('backButton', ({ canGoBack }) => {
    if (handleBack()) return;
    if (canGoBack) window.history.back();
    else void App.minimizeApp();
  }) : null;
  const launch = await App.getLaunchUrl();
  if (launch?.url) handleLink(launch.url);
  return () => { void links.remove(); void back?.remove(); };
}
