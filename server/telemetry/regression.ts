import { createHash, randomUUID } from 'node:crypto';
import type { RegressionResult } from './otel.ts';

export function regressionConfigured(env = process.env) {
  return Boolean(env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY);
}

export async function publishRegression(suite: string, results: readonly RegressionResult[], env = process.env) {
  const publicKey = env.LANGFUSE_PUBLIC_KEY;
  const secretKey = env.LANGFUSE_SECRET_KEY;
  if (!publicKey || !secretKey) throw new Error('Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to publish scores.');
  const { endpoint, langfuseAuthorization, openTelemetry } = await import('./otel.ts');
  const langfuse = {
    url: env.LANGFUSE_BASE_URL || env.LANGFUSE_HOST || 'https://cloud.langfuse.com',
    publicKey, secretKey,
  };
  const scoresUrl = endpoint(langfuse.url, '/api/public/scores');
  const runId = randomUUID();
  const experiment = {
    id: runId,
    dataset: `sphere-${suite}-regression`,
    name: `Sphere ${suite} regression · ${new Date().toISOString()} · ${runId.slice(0, 8)}`,
  };
  const warnings: string[] = [];
  const telemetry = openTelemetry({
    langfuse, serviceName: 'sphere-regression', warn: warning => warnings.push(warning),
  });

  let scores;
  try {
    scores = results.map(result => {
      const id = createHash('sha256').update(`${experiment.dataset}:${result.name}`).digest('hex').slice(0, 32);
      return {
        ...telemetry.recordRegression(experiment, { ...result, id }),
        name: 'regression_pass',
        value: Number(result.passed),
        dataType: 'BOOLEAN',
        environment: 'regression',
      };
    });
  } finally {
    await telemetry.shutdown();
  }
  if (warnings.length) throw new Error(warnings.join(' '));

  for (let start = 0; start < scores.length; start += 100) {
    const response = await fetch(scoresUrl, {
      method: 'POST',
      headers: { authorization: langfuseAuthorization(langfuse), 'content-type': 'application/json' },
      body: JSON.stringify(scores.slice(start, start + 100)),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    if (!response.ok || response.status === 207) {
      throw new Error(`Langfuse did not accept the full score batch (HTTP ${response.status}).`);
    }
  }
  return { name: experiment.name, count: scores.length };
}
