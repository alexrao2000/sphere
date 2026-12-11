const ignore = () => {};

export const noTelemetry = {
  run: (_operation, work) => work(ignore),
  shutdown: async () => {},
};

export async function createTelemetry(env = process.env, warn = console.warn) {
  if (env.OTEL_SDK_DISABLED?.toLowerCase() === 'true') return noTelemetry;

  const collector = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const publicKey = env.LANGFUSE_PUBLIC_KEY;
  const secretKey = env.LANGFUSE_SECRET_KEY;
  if (Boolean(publicKey) !== Boolean(secretKey)) {
    warn('Set both Langfuse project keys to enable Langfuse traces.');
  }
  const langfuse = publicKey && secretKey && {
    url: env.LANGFUSE_BASE_URL || env.LANGFUSE_HOST || 'https://cloud.langfuse.com',
    publicKey,
    secretKey,
  };
  if (!collector && !langfuse) return noTelemetry;

  try {
    const { openTelemetry } = await import('./otel.js');
    return openTelemetry({
      collector,
      collectorBase: !env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
      langfuse,
      serviceName: env.OTEL_SERVICE_NAME || 'salesroom',
      warn,
    });
  } catch {
    warn('Tracing is unavailable. Check the optional dependencies and exporter configuration.');
    return noTelemetry;
  }
}
