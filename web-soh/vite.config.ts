import { existsSync, readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// `npm run cert` creates a self-signed certificate so phones on the LAN can open
// the dev server over HTTPS (Web Bluetooth needs a secure context).
const cert = 'certs/dev-cert.pem';
const key = 'certs/dev-key.pem';
const https = existsSync(cert) && existsSync(key) ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined;
const apiPort = process.env.PORT ?? '8787';

function adminDevRewrite(): Plugin {
  return {
    name: 'admin-dev-rewrite',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && (req.url === '/admin' || req.url.startsWith('/admin?') || req.url === '/admin/')) {
          req.url = '/admin.html';
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), adminDevRewrite()],
  server: {
    port: 5173,
    https,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
      '/p': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: 'index.html',
        admin: 'admin.html',
      },
    },
  },
});
