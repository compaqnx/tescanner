// Generates a self-signed TLS certificate for LAN testing (phones need HTTPS
// for Web Bluetooth). Not for production: use a real certificate there.
import { mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import selfsigned from 'selfsigned';

const ips = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);
const altNames = [
  { type: 2, value: 'localhost' },
  { type: 7, ip: '127.0.0.1' },
  ...ips.map((ip) => ({ type: 7, ip })),
];
const pems = await selfsigned.generate([{ name: 'commonName', value: 'evxscanner-dev' }], {
  days: 365,
  keySize: 2048,
  algorithm: 'sha256',
  extensions: [{ name: 'subjectAltName', altNames }],
});
mkdirSync('certs', { recursive: true });
writeFileSync('certs/dev-cert.pem', pems.cert);
writeFileSync('certs/dev-key.pem', pems.private, { mode: 0o600 });
console.log(`certs/dev-cert.pem + certs/dev-key.pem written for: localhost, 127.0.0.1, ${ips.join(', ')}`);
