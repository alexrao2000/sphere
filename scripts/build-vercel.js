import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { htmlPage, pagePaths, publicAssets, securityHeaders } from '../server/web-files.js';
import { buildBrowser } from './build-browser.js';

const output = new URL('../.vercel/output/', import.meta.url);
const website = new URL('static/', output);
const backend = URL.parse(process.env.SPHERE_API_ORIGIN ?? '');
if (!backend || backend.protocol !== 'https:' || backend.href !== backend.origin + '/') {
  throw new Error('Set SPHERE_API_ORIGIN to the HTTPS origin of the Sphere backend.');
}

await buildBrowser();
await rm(output, { recursive: true, force: true });
await mkdir(website, { recursive: true });
const assets = new Map(publicAssets).set('/index.html', htmlPage);
await Promise.all([...assets].map(([path, [source]]) =>
  copyFile(new URL(source, import.meta.url), new URL(path.slice(1), website))));

const routes = [
  { src: '^/api/(.*)$', dest: backend.origin + '/api/$1' },
  { src: '^/.*$', headers: { ...securityHeaders, 'cache-control': 'no-cache' }, continue: true },
  ...[...pagePaths].map(path => ({ src: '^' + path + '$', dest: '/index.html', methods: ['GET', 'HEAD'] })),
  { handle: 'filesystem' },
];
await writeFile(new URL('config.json', output), JSON.stringify({ version: 3, routes }, null, 2) + '\n');
