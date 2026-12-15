// Local run with accounts switched on, for checking the account pages.
process.env.NODE_ENV = 'development';
process.env.PORT = '8788';
process.env.DATA_DIR = 'data/dev-accounts';
process.env.SESSION_SECRET = 'local-development-secret-at-least-32-chars';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'local-admin-password';
process.env.PUBLIC_URL = 'http://localhost:8788';
process.env.ACCOUNTS = 'true';
await import('../dist/server/server/index.js');
