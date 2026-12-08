// Writes www/config.js with the default Projek server URL baked into the APK.
// Usage: PROJEK_URL=https://projek-demo.onrender.com npm run apk   (or: node scripts/config-url.js <url>)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = (process.argv[2] || process.env.PROJEK_URL || '').trim().replace(/\/+$/, '');
if (url && !/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(url)) {
  console.error('PROJEK_URL tidak valid:', url);
  process.exit(1);
}
fs.writeFileSync(path.join(root, 'www', 'config.js'), `window.PROJEK_DEFAULT_URL = ${JSON.stringify(url)};\n`);
console.log('URL server bawaan APK:', url || '(kosong – diisi pengguna saat pertama buka)');
