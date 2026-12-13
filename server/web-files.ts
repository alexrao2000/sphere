export const pagePaths = new Set(['/', '/chat', '/transactions/new']);
type WebAsset = readonly [path: string, contentType: string];

export const publicAssets = new Map<string, WebAsset>([
  ['/app.js', ['../.build/app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['../public/styles.css', 'text/css; charset=utf-8']],
  ['/atmosphere.css', ['../public/atmosphere.css', 'text/css; charset=utf-8']],
  ['/controls.css', ['../public/controls.css', 'text/css; charset=utf-8']],
  ['/resize-edges.css', ['../public/resize-edges.css', 'text/css; charset=utf-8']],
  ['/icon.png', ['../public/icon.png', 'image/png']],
  ['/blue-marble.jpg', ['../public/blue-marble.jpg', 'image/jpeg']],
  ['/starfield.jpg', ['../public/starfield.jpg', 'image/jpeg']],
]);
export const htmlPage: WebAsset = ['../public/index.html', 'text/html; charset=utf-8'];

export const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};
