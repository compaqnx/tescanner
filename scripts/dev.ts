import { existsSync } from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { adminAccount } from '../src/server/admin/account.js';
import { buildApp } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import { Store } from '../src/server/store/index.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const apiPort = process.env.API_PORT ?? '8787';
const webPort = Number(process.env.WEB_PORT ?? '3000');
const webHost = process.env.HOST ?? '0.0.0.0';

const config = loadConfig({ ...process.env, HOST: '127.0.0.1', PORT: apiPort });
const store = Store.open(config.DATA_DIR, config.defaults);
const app = await buildApp(config, { store });

await app.listen({ host: config.HOST, port: config.PORT });
app.log.info(`Admin console available at ${config.adminPath} (API: ${config.adminApiPath})`);
if (!adminAccount.isConfigured(store)) {
  app.log.warn(`No admin password set: run "npm run admin -- set-password" (or set ADMIN_PASSWORD) to enable ${config.adminPath}.`);
}

const vite = await createViteServer({
  server: {
    host: webHost,
    port: webPort,
    strictPort: true,
    allowedHosts: true,
  },
});

await vite.listen();
vite.printUrls();

const shutdown = async () => {
  await vite.close().catch(() => undefined);
  await app.close().catch(() => undefined);
  store.close();
  process.exit(0);
};

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void shutdown();
  });
}
