import { createApp } from './http.ts';
import { configuredModel } from './model.ts';
import { createTelemetry } from './telemetry/index.ts';

import { connectPostgres } from './database.ts';
import type { SpendLedger } from './model-spend.ts';
const port = Number(process.env.PORT || 4310);
const host = process.env.SPHERE_HOST || '127.0.0.1';
let app: Awaited<ReturnType<typeof createApp>> | undefined;
const telemetry = await createTelemetry();

try {
  app = await createApp({
    database: connectPostgres(),
    createModel: (spend: SpendLedger) => configuredModel(telemetry, spend),
    telemetry,
    exchangeRateMode: process.env.SPHERE_FX_MODE === 'demo' ? 'demo' : 'reference',
    exposeTraceIds: process.env.SPHERE_DEBUG_TRACE_IDS === '1',
    onSeed: () => console.log('Generating sales history for a new database…'),
  });
  const { server } = app;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  console.log(`Sphere is ready at http://${host}:${port}`);
} catch (error) {
  console.error(`Startup failed: ${error instanceof Error ? error.message : String(error)}`);
  if (app) await app.close();
  await telemetry.shutdown();
  process.exitCode = 1;
}

if (app && app.server.listening) {
  const runningApp = app;
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await runningApp.close();
    } finally {
      await telemetry.shutdown();
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, shutdown);
  }
}
