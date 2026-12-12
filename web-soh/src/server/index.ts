import { existsSync } from 'node:fs';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

// Optional .env in the working directory (Node's built-in loader; real env vars win).
if (existsSync('.env')) process.loadEnvFile('.env');

const config = loadConfig();
const app = await buildApp(config);

try {
  await app.listen({ host: config.HOST, port: config.PORT });
  app.log.info(
    `Report service on ${config.tls ? 'https' : 'http'}://${config.HOST}:${config.PORT} — ` +
      `${config.authRequired ? `${config.accessCodes.length} access code(s) required` : 'open mode (no access code)'}`,
  );
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
