// Runs API (port 4000) and Vite dev server (port 5173) together.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const procs = [
  ['api', ['--prefix', 'server', 'run', 'dev']],
  ['app', ['--prefix', 'app', 'run', 'dev']],
].map(([name, args]) => {
  const p = spawn(npm, args, { cwd: root, shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (d) => process.stdout.write(d.toString().split('\n').filter(Boolean).map((l) => `[${name}] ${l}\n`).join(''));
  p.stdout.on('data', out);
  p.stderr.on('data', out);
  p.on('exit', (code) => { console.log(`[${name}] keluar (${code})`); procs.forEach((x) => x.kill()); process.exit(code ?? 0); });
  return p;
});
process.on('SIGINT', () => procs.forEach((p) => p.kill()));
