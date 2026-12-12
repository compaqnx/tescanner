import { existsSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `npm run cert` creates a self-signed certificate so phones on the LAN can open
// the dev server over HTTPS (Web Bluetooth needs a secure context).
const cert = 'certs/dev-cert.pem';
const key = 'certs/dev-key.pem';
const https = existsSync(cert) && existsSync(key) ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined;
const apiPort = process.env.PORT ?? '8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    https,
    proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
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
