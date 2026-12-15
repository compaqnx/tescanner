/**
 * Admin command line (works while the server runs; SQLite handles the locking).
 *
 *   node dist/server/server/cli.js set-password [password]   generates one when omitted
 *   node dist/server/server/cli.js status                    admin configured? active codes?
 *   node dist/server/server/cli.js create-code <label>       prints a new access code
 *
 * In Docker:  docker exec soh-web node dist/server/server/cli.js set-password
 */
import { existsSync } from 'node:fs';
import { adminAccount } from './admin/account.js';
import { loadConfig } from './config.js';
import { Store } from './store/index.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const [command, ...args] = process.argv.slice(2);
const config = loadConfig();
const store = Store.open(config.DATA_DIR, config.defaults);

try {
  switch (command) {
    case 'set-password': {
      const password = await adminAccount.setPassword(store, args[0]);
      store.events.add({ level: 'info', type: 'admin.action', message: 'Admin password set from the command line' });
      console.log(args[0] ? 'Admin password updated.' : `Admin password: ${password}`);
      break;
    }
    case 'status': {
      console.log(JSON.stringify({ adminConfigured: adminAccount.isConfigured(store), activeCodes: store.codes.countActive(), settings: store.settings.get() }, null, 2));
      break;
    }
    case 'create-code': {
      const label = args.join(' ').trim() || 'Created from the command line';
      const { code } = store.codes.create({ label });
      store.events.add({ level: 'info', type: 'admin.action', message: `Access code created from the command line: "${label}"` });
      console.log(`Access code for "${label}": ${code}`);
      break;
    }
    default:
      console.log('Usage: cli.js set-password [password] | status | create-code <label>');
      process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  store.close();
}
