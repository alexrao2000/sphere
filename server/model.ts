import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { noTelemetry, type Telemetry, type TraceRecorder } from './telemetry/index.ts';
import { claudeSpendReservation, claudeUsageMicros, ModelSpendLimitError, modelSpendMeter,
  openAISpendReservation, openAIUsageMicros, type ModelUsage, type SpendLedger, type SpendMeter } from './model-spend.ts';

type ModelSchema = Record<string, unknown> & { properties?: Record<string, unknown>; required?: readonly string[] };

export type ModelRequest = {
  schemaName: string;
  schema: ModelSchema;
  instructions: string;
  input: Record<string, unknown> & { query?: string; question?: string; explorationRequested?: boolean };
  timeoutMs?: number;
  maxTokens?: number;
  recovery?: boolean;
  chat?: boolean;
};
export type Model = (request: ModelRequest) => unknown | Promise<unknown>;
type ModelOptions = { key?: string; baseUrl?: string; request?: typeof fetch; telemetry?: Telemetry; spend?: SpendMeter };
type OpenAIResponse = {
  model?: string;
  usage?: ModelUsage;
  choices?: { finish_reason?: string; message?: { refusal?: string; content?: string } }[];
  status?: string;
  incomplete_details?: { reason?: string };
  output?: { type: string; content?: { type: string; text?: string }[] }[];
};
type ClaudeResponse = {
  total_cost_usd?: number;
  modelUsage?: Record<string, unknown>;
  usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
  is_error?: boolean;
  structured_output?: unknown;
};

const run = promisify(execFile);

function traceModel<T>(model: (request: ModelRequest, record: TraceRecorder) => T, {
  telemetry, provider, requestedModel, reasoningEffort,
}: { telemetry: Telemetry; provider: string; requestedModel?: string; reasoningEffort?: string }) {
  return (input: ModelRequest) => telemetry.run('model', record => {
    record({ provider, requestedModel, reasoningEffort, schema: input.schemaName });
    return model(input, record);
  });
}

async function openAIResponse(
  request: typeof fetch, url: string, options: RequestInit & { body: string },
  spend: SpendMeter | undefined, model: string, maxOutputTokens: number,
): Promise<OpenAIResponse> {
  options.signal?.throwIfAborted();
  const customEndpoint = new URL(url).origin !== 'https://api.openai.com';
  const ratedModel = customEndpoint ? undefined : model;
  const settle = await spend?.reserve(openAISpendReservation(ratedModel, options.body, maxOutputTokens));
  const response = await request(url, options);
  if (!response.ok) {
    if ([400, 401, 403, 404, 413, 422, 429].includes(response.status)) await settle?.(0);
    if (response.status === 429) {
      const failure = await response.json().catch(() => null);
      if (['api_key_spend_limit_exceeded', 'project_spend_limit_exceeded', 'organization_spend_limit_exceeded']
        .includes(failure?.error?.code)) throw new ModelSpendLimitError('The provider spending limit was reached.');
    }
    throw new Error(`Model request returned HTTP ${response.status}.`);
  }
  const result: OpenAIResponse = await response.json();
  await settle?.(openAIUsageMicros(ratedModel, result.usage, customEndpoint));
  return result;
}

export function openAIModel({
  key = process.env.OPENAI_API_KEY,
  baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  name = process.env.OPENAI_MODEL || 'gpt-4o-mini',
  request = fetch,
  telemetry = noTelemetry,
  spend,
}: ModelOptions & { name?: string } = {}) {
  if (!key && !process.env.OPENAI_BASE_URL) return null;
  return traceModel(async ({ schemaName, schema, instructions, input, timeoutMs, maxTokens = 800 }, record) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (key) headers.authorization = `Bearer ${key}`;
    const { choices, usage, model } = await openAIResponse(request, `${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(timeoutMs ?? 12_000),
      body: JSON.stringify({
        model: name,
        store: false,
        max_completion_tokens: maxTokens,
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: JSON.stringify(input) },
        ],
        response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } },
      }),
    }, spend, name, maxTokens);
    record({ responseModel: model, inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens });
    const choice = choices?.[0];
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal || !choice.message?.content) {
      throw new Error('Model did not return a complete structured response.');
    }
    return JSON.parse(choice.message.content);
  }, { telemetry, provider: 'openai', requestedModel: name });
}

const deliberation = /\b(?:prioriti[sz]\w*|reconcil\w*|compar\w*|conflicts?|trade[- ]?offs?|dependencies)\b/i;

export function openAIAutoModel({
  key = process.env.OPENAI_API_KEY,
  baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  request = fetch,
  telemetry = noTelemetry,
  spend,
}: ModelOptions = {}) {
  if (!key && !process.env.OPENAI_BASE_URL) return null;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;

  return async (input: ModelRequest) => {
    const { schemaName, schema, instructions, input: data, timeoutMs, maxTokens = 800 } = input;
    const prompt = data.query ?? data.question ?? '';
    const effort = input.recovery || prompt.length > 700 || deliberation.test(prompt) ? 'medium' : 'low';
    const signal = AbortSignal.timeout(timeoutMs ?? 12_000);

    function attempt(name: string, reasoningEffort: 'low' | 'medium') {
      return traceModel(async (_input, record) => {
        const maxOutputTokens = Math.max(maxTokens, reasoningEffort === 'medium' ? 2400 : 1500);
        const { status, incomplete_details: incomplete, output, model, usage } = await openAIResponse(request, `${baseUrl.replace(/\/$/, '')}/responses`, {
          method: 'POST', headers, signal,
          body: JSON.stringify({
            model: name, store: false, instructions, input: JSON.stringify(data),
            reasoning: { effort: reasoningEffort },
            max_output_tokens: maxOutputTokens,
            text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } },
          }),
        }, spend, name, maxOutputTokens);
        record({ responseModel: model, inputTokens: usage?.input_tokens, outputTokens: usage?.output_tokens });
        if (status === 'incomplete' && incomplete?.reason === 'max_output_tokens') {
          record({ fallbackReason: 'output_limit' });
          return null;
        }
        const content = output?.filter(item => item.type === 'message').flatMap(item => item.content ?? []) ?? [];
        const text = content.filter(part => part.type === 'output_text').map(part => part.text).join('');
        if (status !== 'completed' || !text || content.some(part => part.type === 'refusal')) {
          throw new Error('Model did not return a complete structured response.');
        }
        return { data: JSON.parse(text) };
      }, { telemetry, provider: 'openai', requestedModel: name, reasoningEffort })(input);
    }

    const result = await attempt('gpt-6-luna', effort) ?? await attempt('gpt-5.4-mini', 'low');
    if (!result) throw new Error('Both Auto models reached their output limits.');
    return result.data;
  };
}

function claudeCliModel(telemetry: Telemetry, spend?: SpendMeter) {
  return traceModel(async ({ schemaName, schema, instructions, input, timeoutMs, maxTokens, chat }, record) => {
    const useHaiku = Boolean(input.explorationRequested) || schemaName === 'conversation_title' || schemaName === 'request_route' || schemaName.startsWith('memory_');
    if (useHaiku) record({ requestedModel: 'haiku', reasoningEffort: 'low' });
    const settle = await spend?.reserve(claudeSpendReservation(instructions, input, maxTokens));
    let stdout;
    let failed = false;
    try {
      ({ stdout } = await run('claude', [
        '-p', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
        '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
        ...(chat ? ['--max-turns', '1'] : []),
        ...(useHaiku ? ['--model', 'haiku', '--effort', 'low'] : []),
        '--system-prompt', instructions, '--', JSON.stringify(input),
      ], {
        timeout: timeoutMs, maxBuffer: 2_000_000,
        ...(chat && { env: { ...process.env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxTokens) } }),
      }));
    } catch (error) {
      failed = true;
      const failure = error as { code?: string; stdout?: string };
      if (failure.code === 'ENOENT') await settle?.(0);
      if (!failure.stdout) throw new Error('Claude CLI model call failed. Check that the CLI is installed, signed in, and reachable.');
      stdout = failure.stdout;
    }
    const result: ClaudeResponse = JSON.parse(stdout);
    await settle?.(claudeUsageMicros(result));
    const models = Object.keys(result.modelUsage || {});
    const usage = result.usage;
    record({
      responseModel: models.length === 1 ? models[0] : undefined,
      inputTokens: typeof usage?.input_tokens === 'number' && Number.isFinite(usage.input_tokens)
        ? usage.input_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0)
        : undefined,
      outputTokens: usage?.output_tokens,
    });
    if (failed || result.is_error || !result.structured_output) throw new Error('Claude CLI did not return structured output.');
    return result.structured_output;
  }, { telemetry, provider: 'anthropic' });
}

export function configuredModel(telemetry: Telemetry = noTelemetry, ledger?: SpendLedger): Model | null {
  const spend = ledger && modelSpendMeter(ledger, { limitUsd: process.env.SPHERE_MODEL_SPEND_LIMIT_USD });
  if (process.env.MODEL_PROVIDER === 'claude-cli') return claudeCliModel(telemetry, spend);
  const primary = process.env.OPENAI_MODEL === 'auto' ? openAIAutoModel({ telemetry, spend }) : openAIModel({ telemetry, spend });
  const title = openAIModel({ telemetry, spend, name: 'gpt-4o-mini' });
  return primary && (request => (request.schemaName === 'conversation_title' && title ? title : primary)(request));
}
