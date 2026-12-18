import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ROOT_CONTEXT, SpanStatusCode, trace, type Attributes, type Context } from '@opentelemetry/api';
import { ExportResultCode } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { JsonTraceSerializer } from '@opentelemetry/otlp-transformer';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BasicTracerProvider, BatchSpanProcessor, type ReadableSpan, type SpanExporter } from '@opentelemetry/sdk-trace-base';

import type { TraceRecorder } from './index.ts';

export type LangfuseConfig = { url: string; publicKey: string; secretKey: string };
export type RegressionResult = { name: string; passed: boolean; durationMs: number };
type Experiment = { id: string; name: string; dataset: string };
type Warn = (message: string) => void;
type TelemetryOptions = {
  collector?: string; collectorBase?: boolean; langfuse?: LangfuseConfig; traceFile?: string; serviceName: string; warn: Warn;
};

const type = 'langfuse.observation.type';
const operations: Record<string, { type?: string; fields: Record<string, string> }> = {
  seed: { type: 'span', fields: { count: 'salesroom.seed.transaction_count' } },
  chat: { type: 'span', fields: {
    outcome: 'salesroom.chat.outcome', confidence: 'salesroom.chat.confidence', tool: 'salesroom.chat.tool',
    attachmentCount: 'salesroom.chat.attachment_count', followUp: 'salesroom.chat.follow_up',
    learned: 'salesroom.chat.learned', route: 'salesroom.chat.route', reasonCode: 'salesroom.chat.reason_code',
    draftSource: 'salesroom.chat.draft_source',
  } },
  'agent.memory': { type: 'span', fields: {
    action: 'salesroom.memory.action', aliases: 'salesroom.memory.alias_count',
    hasContext: 'salesroom.memory.has_context', learned: 'salesroom.memory.learned',
    changed: 'salesroom.memory.changed_count', selected: 'salesroom.memory.selected_count', reviewed: 'salesroom.memory.reviewed',
  } },
  'agent.interpret': { type: 'span', fields: { route: 'salesroom.interpret.route' } },
  'agent.route': { type: 'span', fields: { decision: 'salesroom.route.decision', outcome: 'salesroom.route.outcome' } },
  'agent.validate': { type: 'span', fields: {
    source: 'salesroom.validate.source', outcome: 'salesroom.validate.outcome', filterCount: 'salesroom.validate.filter_count',
  } },
  'agent.tool': { type: 'span', fields: { tool: 'salesroom.tool.name', outcome: 'salesroom.tool.outcome' } },
  'agent.recover': { type: 'span', fields: {
    operation: 'salesroom.recovery.operation', outcome: 'salesroom.recovery.outcome',
  } },
  'agent.query': { type: 'span', fields: {
    operation: 'salesroom.query.operation', count: 'salesroom.query.result_count', filterCount: 'salesroom.query.filter_count',
    baselineCount: 'salesroom.query.baseline_count', groups: 'salesroom.query.group_count',
    queryCount: 'salesroom.query.query_count', calculationCount: 'salesroom.query.calculation_count',
    limited: 'salesroom.query.limited',
  } },
  transaction: { fields: {
    source: 'salesroom.transaction.source', duplicate: 'salesroom.transaction.duplicate', drift: 'salesroom.transaction.drift',
  } },
  'transaction.approval': { type: 'span', fields: {
    decision: 'salesroom.approval.decision', outcome: 'salesroom.approval.outcome',
  } },
  model: {
    type: 'generation',
    fields: {
      schema: 'salesroom.model.schema',
      provider: 'gen_ai.provider.name',
      requestedModel: 'gen_ai.request.model',
      reasoningEffort: 'salesroom.model.reasoning_effort',
      fallbackReason: 'salesroom.model.fallback_reason',
      responseModel: 'gen_ai.response.model',
      inputTokens: 'gen_ai.usage.input_tokens',
      outputTokens: 'gen_ai.usage.output_tokens',
    },
  },
};

class AgentSpanProcessor extends BatchSpanProcessor {
  override onEnd(span: ReadableSpan) {
    if (span.attributes[type]) super.onEnd(span);
  }
}

export function endpoint(value: string, suffix = '') {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Invalid trace destination');
  }
  if (suffix) url.pathname = url.pathname.replace(/\/$/, '') + suffix;
  return url.toString();
}

export function langfuseAuthorization({ publicKey, secretKey }: Pick<LangfuseConfig, 'publicKey' | 'secretKey'>) {
  return 'Basic ' + Buffer.from(`${publicKey}:${secretKey}`).toString('base64');
}

export function langfuseTransport(config: LangfuseConfig) {
  const target = endpoint(config.url, '/api/public/otel/v1/traces');
  const authorization = langfuseAuthorization(config);
  return async (body: string | Uint8Array<ArrayBuffer>) => {
    const response = await fetch(target, {
      method: 'POST',
      headers: {
        authorization,
        'content-type': 'application/json',
        'x-langfuse-ingestion-version': '4',
      },
      body,
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Langfuse rejected the trace export (HTTP ${response.status}).`);
    }
    const bodyText = await response.text();
    const result = bodyText ? JSON.parse(bodyText) : {};
    if (Number(result.partialSuccess?.rejectedSpans) > 0) throw new Error('Langfuse rejected some spans.');
  };
}

function langfuseExporter(config: LangfuseConfig, warn: Warn): SpanExporter {
  const send = langfuseTransport(config);
  let reported = false;
  return {
    export(spans, complete) {
      const data = JsonTraceSerializer.serializeRequest(spans);
      if (!data) {
        complete({ code: ExportResultCode.FAILED });
        return;
      }
      send(Buffer.from(data))
        .then(() => complete({ code: ExportResultCode.SUCCESS }), () => {
          if (!reported) warn('Langfuse trace export failed. Check the project keys and endpoint.');
          reported = true;
          complete({ code: ExportResultCode.FAILED });
        });
    },
    shutdown: async () => {},
  };
}

function localTraceExporter(filename: string, warn: Warn): SpanExporter {
  let reported = false;
  let pending = Promise.resolve();
  return {
    export(spans, complete) {
      const request = JsonTraceSerializer.serializeRequest(spans);
      if (!request) {
        complete({ code: ExportResultCode.FAILED });
        return;
      }
      const line = Buffer.concat([request, Buffer.from('\n')]);
      pending = pending.then(() => mkdir(dirname(filename), { recursive: true, mode: 0o700 }))
        .then(() => appendFile(filename, line, { mode: 0o600 }))
        .then(() => complete({ code: ExportResultCode.SUCCESS }), () => {
          if (!reported) warn('Local trace export failed. Check that the trace file is writable.');
          reported = true;
          complete({ code: ExportResultCode.FAILED });
        });
    },
    shutdown: () => pending,
  };
}

export function openTelemetry({ collector, collectorBase, langfuse, traceFile, serviceName, warn }: TelemetryOptions) {
  const processors: BatchSpanProcessor[] = [];
  if (traceFile) {
    processors.push(new BatchSpanProcessor(localTraceExporter(traceFile, warn), { scheduledDelayMillis: 1000 }));
  }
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
  const context = new AsyncLocalStorage<{ context: Context; session?: string }>();

  return {
    recordRegression(experiment: Experiment, result: RegressionResult & { id: string }) {
      const end = Date.now();
      const attributes = {
        [type]: 'span',
        'langfuse.environment': 'regression',
        'langfuse.experiment.id': experiment.id,
        'langfuse.experiment.name': experiment.name,
        'langfuse.experiment.dataset.id': experiment.dataset,
        'langfuse.experiment.item.id': result.id,
        'langfuse.experiment.item.expected_output': JSON.stringify({ passed: true }),
        'langfuse.observation.input': JSON.stringify({ check: result.name }),
        'langfuse.observation.output': JSON.stringify({ passed: result.passed }),
      };
      const span = tracer.startSpan(result.name, { attributes, startTime: end - result.durationMs }, ROOT_CONTEXT);
      const ids = span.spanContext();
      span.setAttribute('langfuse.experiment.item.root_observation_id', ids.spanId);
      if (!result.passed) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end(end);
      return { traceId: ids.traceId, observationId: ids.spanId };
    },
    async run<T>(operation: string, work: (record: TraceRecorder, traceId?: string) => T, sessionId?: string): Promise<Awaited<T>> {
      const parent = context.getStore();
      const session = sessionId ?? parent?.session;
      const parentContext = parent?.context ?? ROOT_CONTEXT;
      const spec = Object.hasOwn(operations, operation) ? operations[operation] : undefined;
      const attributes: Attributes = spec?.type ? { [type]: spec.type } : {};
      if (session) attributes['langfuse.session.id'] = session;
      const span = tracer.startSpan(`salesroom.${operation}`, { attributes }, parentContext);
      const record: TraceRecorder = detail => {
        for (const [key, attribute] of Object.entries(spec?.fields ?? {})) {
          const value = detail[key];
          if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
            span.setAttribute(attribute, value);
          }
        }
        const model = detail.responseModel || detail.requestedModel;
        if (operation === 'model' && typeof model === 'string') span.setAttribute('langfuse.observation.model.name', model);
      };

      try {
        return await context.run({ context: trace.setSpan(parentContext, span), session },
          () => work(record, span.spanContext().traceId));
      } catch (error) {
        if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' &&
            Number.isInteger(error.status)) span.setAttribute('http.response.status_code', error.status);
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    },
    async shutdown() {
      const results = await Promise.allSettled(processors.map(processor => processor.shutdown()));
      if (results.some(result => result.status === 'rejected')) {
        warn('Some queued traces could not be exported during shutdown.');
      }
    },
  };
}
