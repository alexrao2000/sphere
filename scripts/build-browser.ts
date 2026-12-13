import { build, context, type BuildOptions } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';

const options: BuildOptions = {
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  entryPoints: ['public/app.ts'],
  outfile: '.build/app.js',
  bundle: true,
  format: 'esm',
  minify: true,
  target: ['es2023'],
  define: { 'process.env.NODE_ENV': '"production"' },
};

export async function watchBrowser() {
  const browser = await context({
    ...options, minify: false, sourcemap: 'inline',
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  try {
    await browser.rebuild();
    await browser.watch();
    return browser;
  } catch (error) {
    await browser.dispose();
    throw error;
  }
}

export const buildBrowser = () => build(options);

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await buildBrowser();
