import type { RegressionResult } from '../server/telemetry/otel.ts';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { publishRegression, regressionConfigured } from '../server/telemetry/regression.ts';

if (!regressionConfigured()) {
  console.error('Set both Langfuse project keys for export. Use npm run eval for the local suite.');
  process.exitCode = 1;
} else {
  const results = new Map<string, RegressionResult>();
  const tests = run({ files: ['test/salesroom.test.js'] });
  for (const [event, passed] of [['test:pass', true], ['test:fail', false]] as const) {
    tests.on(event, ({ name, nesting, details, skip, todo }) => {
      if (!passed) process.exitCode = 1;
      if (skip || todo || (!nesting && name === 'agent evaluation')) return;
      results.set(name, { name, passed, durationMs: details.duration_ms });
    });
  }
  await new Promise<void>((resolve, reject) => {
    tests.compose(spec).on('error', reject).on('end', resolve).pipe(process.stdout, { end: false });
  });
  try {
    if (!results.size) throw new Error('No backend case results were available to publish.');
    const report = await publishRegression('backend', [...results.values()]);
    console.log(`Published ${report.count} checks to Langfuse. ${report.name}`);
  } catch (error) {
    process.exitCode = 1;
    console.error(error instanceof Error ? error.message : String(error));
  }
}
