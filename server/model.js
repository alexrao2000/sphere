import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { noTelemetry } from './telemetry/index.js';
import { claudeSpendReservation, claudeUsageMicros, ModelSpendLimitError, modelSpendMeter,
  openAISpendReservation, openAIUsageMicros } from './model-spend.js';

const run = promisify(execFile);

function traceModel(model, { telemetry, provider, requestedModel, reasoningEffort }) {
  return input => telemetry.run('model', record => {
    record({ provider, requestedModel, reasoningEffort, schema: input.schemaName });
    return model(input, record);
  });
}

async function openAIResponse(request, url, options, spend, model, maxOutputTokens) {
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
  const result = await response.json();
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
} = {}) {
  if (!key && !process.env.OPENAI_BASE_URL) return null;
  return traceModel(async ({ schemaName, schema, instructions, input, timeoutMs, maxTokens = 800 }, record) => {
    const headers = { 'content-type': 'application/json' };
    if (key) headers.authorization = `Bearer ${key}`;
    const { choices, usage, model } = await openAIResponse(request, `${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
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
} = {}) {
  if (!key && !process.env.OPENAI_BASE_URL) return null;
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;

  return async input => {
    const { schemaName, schema, instructions, input: data, timeoutMs, maxTokens = 800 } = input;
    const prompt = data.query ?? data.question ?? '';
    const effort = input.recovery || prompt.length > 700 || deliberation.test(prompt) ? 'medium' : 'low';
    const signal = AbortSignal.timeout(timeoutMs);

    function attempt(name, reasoningEffort) {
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
        const content = output?.filter(item => item.type === 'message').flatMap(item => item.content) ?? [];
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

function claudeCliModel(telemetry, spend) {
  return traceModel(async ({ schemaName, schema, instructions, input, timeoutMs, maxTokens, chat }, record) => {
    const useHaiku = Boolean(input.explorationRequested) || schemaName === 'conversation_title';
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
      if (error.code === 'ENOENT') await settle?.(0);
      if (!error.stdout) throw new Error('Claude CLI model call failed. Check that the CLI is installed, signed in, and reachable.');
      stdout = error.stdout;
    }
    const result = JSON.parse(stdout);
    await settle?.(claudeUsageMicros(result));
    const models = Object.keys(result.modelUsage || {});
    const usage = result.usage;
    record({
      responseModel: models.length === 1 ? models[0] : undefined,
      inputTokens: Number.isFinite(usage?.input_tokens)
        ? usage.input_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0)
        : undefined,
      outputTokens: usage?.output_tokens,
    });
    if (failed || result.is_error || !result.structured_output) throw new Error('Claude CLI did not return structured output.');
    return result.structured_output;
  }, { telemetry, provider: 'anthropic' });
}

export function configuredModel(telemetry = noTelemetry, ledger) {
  const spend = ledger && modelSpendMeter(ledger, { limitUsd: process.env.SPHERE_MODEL_SPEND_LIMIT_USD });
  if (process.env.MODEL_PROVIDER === 'claude-cli') return claudeCliModel(telemetry, spend);
  const primary = process.env.OPENAI_MODEL === 'auto' ? openAIAutoModel({ telemetry, spend }) : openAIModel({ telemetry, spend });
  const title = openAIModel({ telemetry, spend, name: 'gpt-4o-mini' });
  return primary && (request => (request.schemaName === 'conversation_title' ? title : primary)(request));
}
