import { createApp } from './http.js';
import { configuredModel } from './model.js';
import { createTelemetry } from './telemetry/index.js';

import { connectPostgres } from './database.js';
const port = Number(process.env.PORT || 4310);
const host = process.env.SPHERE_HOST || '127.0.0.1';
let app;
const telemetry = await createTelemetry();

try {
  app = await createApp({
    database: connectPostgres(),
    createModel: spend => configuredModel(telemetry, spend),
    telemetry,
    exposeTraceIds: process.env.SPHERE_DEBUG_TRACE_IDS === '1',
    onSeed: () => console.log('Generating sales history for a new database…'),
  });
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(port, host, resolve);
  });
  console.log(`Sphere is ready at http://${host}:${port}`);
} catch (error) {
  console.error(`Startup failed: ${error.message}`);
  if (app) await app.close();
  await telemetry.shutdown();
  process.exitCode = 1;
}

if (app && app.server.listening) {
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await app.close();
    } finally {
      await telemetry.shutdown();
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, shutdown);
  }
}
