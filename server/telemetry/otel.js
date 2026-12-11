import { AsyncLocalStorage } from 'node:async_hooks';
import { ROOT_CONTEXT, SpanStatusCode, trace } from '@opentelemetry/api';
import { ExportResultCode } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { JsonTraceSerializer } from '@opentelemetry/otlp-transformer';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BasicTracerProvider, BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';

const type = 'langfuse.observation.type';
const operations = {
  seed: { type: 'span', fields: { count: 'salesroom.seed.transaction_count' } },
  chat: { type: 'span', fields: { outcome: 'salesroom.chat.outcome', confidence: 'salesroom.chat.confidence' } },
  transaction: { fields: {
    source: 'salesroom.transaction.source', duplicate: 'salesroom.transaction.duplicate', drift: 'salesroom.transaction.drift',
  } },
  model: {
    type: 'generation',
    fields: {
      schema: 'salesroom.model.schema',
      provider: 'gen_ai.provider.name',
      requestedModel: 'gen_ai.request.model',
      responseModel: 'gen_ai.response.model',
      inputTokens: 'gen_ai.usage.input_tokens',
      outputTokens: 'gen_ai.usage.output_tokens',
    },
  },
};

class AgentSpanProcessor extends BatchSpanProcessor {
  onEnd(span) {
    if (span.attributes[type]) super.onEnd(span);
  }
}

function endpoint(value, suffix = '') {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Invalid trace destination');
  }
  if (suffix) url.pathname = url.pathname.replace(/\/$/, '') + suffix;
  return url.toString();
}

function langfuseExporter({ url, publicKey, secretKey }, warn) {
  const target = endpoint(url, '/api/public/otel/v1/traces');
  const authorization = 'Basic ' + Buffer.from(`${publicKey}:${secretKey}`).toString('base64');
  let reported = false;
  return {
    export(spans, complete) {
      fetch(target, {
        method: 'POST',
        headers: {
          authorization,
          'content-type': 'application/json',
          'x-langfuse-ingestion-version': '4',
        },
        body: JsonTraceSerializer.serializeRequest(spans),
        signal: AbortSignal.timeout(3500),
        redirect: 'error',
      }).then(async response => {
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error('Langfuse rejected the trace export');
        }
        const body = await response.text();
        const result = body ? JSON.parse(body) : {};
        if (Number(result.partialSuccess?.rejectedSpans) > 0) {
          throw new Error('Langfuse rejected some spans');
        }
      }).then(() => complete({ code: ExportResultCode.SUCCESS }), () => {
        if (!reported) warn('Langfuse trace export failed. Check the project keys and endpoint.');
        reported = true;
        complete({ code: ExportResultCode.FAILED });
      });
    },
    shutdown: async () => {},
  };
}

export function openTelemetry({ collector, collectorBase, langfuse, serviceName, warn }) {
  const processors = [];
  if (collector) {
    try {
      const exporter = new OTLPTraceExporter({
        url: endpoint(collector, collectorBase ? '/v1/traces' : ''),
        timeoutMillis: 3500,
      });
      processors.push(new BatchSpanProcessor(exporter));
    } catch {
      warn('The OpenTelemetry collector URL is invalid.');
    }
  }
  if (langfuse) {
    try {
      processors.push(new AgentSpanProcessor(langfuseExporter(langfuse, warn)));
    } catch {
      warn('The Langfuse base URL is invalid.');
    }
  }

  const provider = new BasicTracerProvider({
    resource: resourceFromAttributes({ 'service.name': serviceName }),
    spanProcessors: processors,
  });
  const tracer = provider.getTracer('salesroom');
  const context = new AsyncLocalStorage();

  return {
    async run(operation, work) {
      const spec = operations[operation];
      const attributes = spec.type ? { [type]: spec.type } : {};
      const span = tracer.startSpan(`salesroom.${operation}`, { attributes }, context.getStore() || ROOT_CONTEXT);
      const record = detail => {
        for (const [key, attribute] of Object.entries(spec.fields)) {
          const value = detail[key];
          if (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
            span.setAttribute(attribute, value);
          }
        }
        if (operation === 'model' && typeof (detail.responseModel || detail.requestedModel) === 'string') {
          span.setAttribute('langfuse.observation.model.name', detail.responseModel || detail.requestedModel);
        }
      };

      try {
        return await context.run(trace.setSpan(context.getStore() || ROOT_CONTEXT, span), () => work(record));
      } catch (error) {
        if (Number.isInteger(error?.status)) span.setAttribute('http.response.status_code', error.status);
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    },
    async shutdown() {
      try {
        await provider.shutdown();
      } catch {
        warn('Some queued traces could not be exported during shutdown.');
      }
    },
  };
}
