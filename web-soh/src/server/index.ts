import { existsSync } from 'node:fs';
import { adminAccount } from './admin/account.js';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { Store } from './store/index.js';

// Optional .env in the working directory (Node's built-in loader; real env vars win).
if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
const store = Store.open(config.DATA_DIR, config.defaults);
const app = await buildApp(config, { store });

try {
  await app.listen({ host: config.HOST, port: config.PORT });
  const settings = store.settings.get();
  app.log.info(
    `SOH service on ${config.tls ? 'https' : 'http'}://${config.HOST}:${config.PORT} (admin: ${config.adminPath}) — ` +
      `${settings.requireCode ? `access code required (${store.codes.countActive()} active)` : 'open mode (no access code)'}`,
  );
  if (!adminAccount.isConfigured(store)) {
    app.log.warn(`No admin password set: run "npm run admin -- set-password" (or set ADMIN_PASSWORD) to enable ${config.adminPath}.`);
  }
  store.events.add({ level: 'info', type: 'system.start', message: `Service started (${process.env.APP_VERSION ?? 'dev'})` });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => {
      store.close();
      process.exit(0);
    });
  });
}
