import { watchBrowser } from './build-browser.ts';

const browser = await watchBrowser();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void browser.dispose());
}
try {
  await import('../server/index.ts');
  if (process.exitCode) await browser.dispose();
} catch (error) {
  await browser.dispose();
  throw error;
}
