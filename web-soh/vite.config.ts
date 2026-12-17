import { existsSync, readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// `npm run cert` creates a self-signed certificate so phones on the LAN can open
// the dev server over HTTPS (Web Bluetooth needs a secure context).
const cert = 'certs/dev-cert.pem';
const key = 'certs/dev-key.pem';
const https = existsSync(cert) && existsSync(key) ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined;
const apiPort = process.env.API_PORT ?? '8787';

const trimmedAdminPath = (process.env.ADMIN_PATH ?? '').trim().replace(/^\/+|\/+$/g, '');
const rawAdminPath = trimmedAdminPath ? `/${trimmedAdminPath}` : '';
const adminPath = /^\/[a-zA-Z0-9_@-]{4,64}$/.test(rawAdminPath) ? rawAdminPath : '/ops-7k9m2p';
const adminApiPath = adminPath === '/admin' ? '/api/admin' : `/api/_${adminPath.slice(1)}`;

function adminDevPlugin(): Plugin {
  return {
    name: 'admin-dev-rewrite',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '/').split('?')[0]!;
        if (pathname === '/admin.html' || (adminPath !== '/admin' && (pathname === '/admin' || pathname.startsWith('/admin/')))) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
          res.setHeader('Cache-Control', 'no-store');
          res.end('{"error":"not found"}');
          return;
        }
        if (pathname === adminPath || pathname === `${adminPath}/`) {
          req.url = '/admin.html';
          res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
          res.setHeader('Cache-Control', 'no-store');
        }
        next();
      });
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (ctx.server && ctx.filename.endsWith('admin.html')) {
          return html.replace(
            '</head>',
            `    <meta name="admin-api-base" content="${adminApiPath}" />\n  </head>`,
          );
        }
        return html;
      },
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    adminDevPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
      manifest: {
        id: '/',
        name: 'EVxScanner EV Health',
        short_name: 'EVxScanner',
        description: 'Browser-based EV battery State of Health (SOH) scanner via Web Bluetooth and USB OBD-II adapters.',
        theme_color: '#111114',
        background_color: '#111114',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: ['admin.html', 'assets/aistudio/**', 'downloads/**'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/p\//, /^\/ops-/, /^\/admin/, /^\/robots\.txt$/, /^\/sitemap\.xml$/, /^\/llms/],
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: Number(process.env.WEB_PORT ?? '3000'),
    allowedHosts: true,
    https,
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
      '/p': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
      '/robots.txt': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
      '/sitemap.xml': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
      '/llms.txt': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
      '/llms-full.txt': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist/client',
    rollupOptions: {
      // Two pages: the scanner and the admin area (separate bundles).
      input: { main: 'index.html', admin: 'admin.html' },
    },
    emptyOutDir: true,
    sourcemap: false,
  },
});
