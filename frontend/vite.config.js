import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { adminPortalPath, isAdminPortalPath, isLegacyAdminPath, withAdminPortalPath } from '../shared/admin-portal.js';

const adminPortal = {
  name: 'burnrate-admin-portal',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (!isLegacyAdminPath(req.url.split('?')[0])) return next();
      res.statusCode = 404;
      res.end('Not Found');
    });
  },
  transformIndexHtml(html, { server, originalUrl, path }) {
    return server && isAdminPortalPath((originalUrl ?? path).split('?')[0]) ? withAdminPortalPath(html) : html;
  },
  generateBundle: {
    order: 'post',
    handler(_options, bundle) {
      this.emitFile({
        type: 'asset',
        fileName: `${adminPortalPath.slice(1)}/index.html`,
        source: withAdminPortalPath(bundle['index.html'].source),
      });
    },
  },
};

const envDir = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig(({ mode }) => {
  const native = mode === 'native';
  const env = loadEnv(mode, envDir, '');
  let apiOrigin;
  if (native) {
    const url = new URL(env.VITE_BURNRATE_API_URL || 'invalid:');
    const local = env.VITE_BURNRATE_LOCAL_API === 'true' && url.protocol === 'http:' && url.hostname === '127.0.0.1';
    if ((!local && url.protocol !== 'https:') || url.href !== `${url.origin}/`) {
      throw new Error('Set VITE_BURNRATE_API_URL to the HTTPS API origin. Local testing accepts HTTP on 127.0.0.1 with VITE_BURNRATE_LOCAL_API=true.');
    }
    apiOrigin = url.origin;
  }
  return {
    envDir,
    plugins: [react(), !native && adminPortal, native && {
      name: 'burnrate-native-html',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          const policy = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ${apiOrigin}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'`;
          return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
            .replace('initial-scale=1.0', 'initial-scale=1.0, viewport-fit=cover');
        },
      },
    }],
    define: { __BURNRATE_NATIVE_API_ORIGIN__: JSON.stringify(apiOrigin || '') },
    build: {
      ...(native && { outDir: 'dist-native' }),
      assetsInlineLimit: (path) => path.endsWith('.woff2') ? false : undefined,
      rolldownOptions: {
        output: { codeSplitting: { groups: [{ name: 'charts', test: /node_modules\/(recharts|recharts-scale|d3-[^/]+|victory-vendor)\// }] } },
      },
    },
    server: {
      host: '127.0.0.1',
      strictPort: true,
      proxy: { '/api': { target: `http://127.0.0.1:${env.PORT || 4000}`, changeOrigin: false } },
    },
  };
});
