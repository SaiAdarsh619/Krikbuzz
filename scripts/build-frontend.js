const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const output = path.join(root, 'dist');
const apiBase = String(process.env.KRIKBUZZ_API_BASE_URL || '').trim().replace(/\/$/, '');

if (apiBase && !/^https:\/\//i.test(apiBase)) {
  throw new Error('KRIKBUZZ_API_BASE_URL must be an HTTPS origin when building for deployment.');
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
fs.copyFileSync(path.join(root, 'public', 'index.html'), path.join(output, 'index.html'));
fs.writeFileSync(
  path.join(output, 'runtime-config.js'),
  `window.KRIKBUZZ_API_BASE_URL = ${JSON.stringify(apiBase)};\n`,
);
process.stdout.write(`Built static frontend in dist${apiBase ? ' with a configured API origin' : ''}.\n`);
