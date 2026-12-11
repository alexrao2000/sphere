import { createApp } from './http.js';
import { configuredModel } from './model.js';

const filename = process.env.DATABASE_PATH || '.data/salesroom.sqlite';
const port = Number(process.env.PORT || 4310);
let app;

try {
  app = await createApp({
    filename,
    model: configuredModel(),
    onSeed: () => console.log('Generating sales history for a new database…'),
  });
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(port, '127.0.0.1', resolve);
  });
  console.log(`Salesroom is ready at http://127.0.0.1:${port}`);
} catch (error) {
  console.error(`Startup failed: ${error.message}`);
  if (app) await app.close();
  process.exitCode = 1;
}

if (app && app.server.listening) {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => app.close());
  }
}
