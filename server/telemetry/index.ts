export type TraceDetails = Record<string, unknown>;
export type TraceRecorder = (details: TraceDetails) => void;
export interface Telemetry {
  run<T>(operation: string, work: (record: TraceRecorder, traceId?: string) => T, sessionId?: string): T | Promise<Awaited<T>>;
  shutdown(): Promise<void>;
}

const ignore: TraceRecorder = () => {};

export const noTelemetry: Telemetry = {
  run: (_operation, work) => work(ignore),
  shutdown: async () => {},
};

export async function createTelemetry(env: NodeJS.ProcessEnv = process.env, warn = console.warn): Promise<Telemetry> {
  if (env.OTEL_SDK_DISABLED?.toLowerCase() === 'true') return noTelemetry;

  const collector = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const publicKey = env.LANGFUSE_PUBLIC_KEY;
  const secretKey = env.LANGFUSE_SECRET_KEY;
  if (Boolean(publicKey) !== Boolean(secretKey)) {
    warn('Set both Langfuse project keys to enable Langfuse traces.');
  }
  const langfuse = publicKey && secretKey ? {
    url: env.LANGFUSE_BASE_URL || env.LANGFUSE_HOST || 'https://cloud.langfuse.com',
    publicKey,
    secretKey,
  } : undefined;
  const database = env.DATABASE_PATH && env.DATABASE_PATH !== ':memory:' ? env.DATABASE_PATH : '.data/salesroom.sqlite';
  const traceFile = env.SPHERE_TRACE_FILE || database + '.traces.jsonl';

  try {
    const { openTelemetry } = await import('./otel.ts');
    return openTelemetry({
      collector,
      collectorBase: !env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
      langfuse,
      traceFile,
      serviceName: env.OTEL_SERVICE_NAME || 'salesroom',
      warn,
    });
  } catch {
    warn('Tracing is unavailable. Check that the OpenTelemetry dependencies are installed.');
    return noTelemetry;
  }
}
