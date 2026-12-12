import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { noTelemetry } from './telemetry/index.js';

const run = promisify(execFile);

function traceModel(model, { telemetry, provider, requestedModel, reasoningEffort }) {
  return input => telemetry.run('model', record => {
    record({ provider, requestedModel, reasoningEffort, schema: input.schemaName });
    return model(input, record);
  });
}

export function openAIModel({
  key = process.env.OPENAI_API_KEY,
  baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  name = process.env.OPENAI_MODEL || 'gpt-4o-mini',
  request = fetch,
  telemetry = noTelemetry,
} = {}) {
  if (!key && !process.env.OPENAI_BASE_URL) return null;
  return traceModel(async ({ schemaName, schema, instructions, input, timeoutMs, maxTokens = 800 }, record) => {
    const headers = { 'content-type': 'application/json' };
    if (key) headers.authorization = `Bearer ${key}`;
    const response = await request(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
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
    });
    if (!response.ok) throw new Error(`Model request returned HTTP ${response.status}.`);
    const { choices, usage, model } = await response.json();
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
} = {}) {
  if (!key && !process.env.OPENAI_BASE_URL) return null;
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;

  return async input => {
    const { schemaName, schema, instructions, input: data, timeoutMs, maxTokens = 800 } = input;
    const prompt = data.query ?? data.question ?? '';
    const effort = prompt.length > 700 || deliberation.test(prompt) ? 'medium' : 'low';
    const signal = AbortSignal.timeout(timeoutMs);

    function attempt(name, reasoningEffort) {
      return traceModel(async (_input, record) => {
        const response = await request(`${baseUrl.replace(/\/$/, '')}/responses`, {
          method: 'POST', headers, signal,
          body: JSON.stringify({
            model: name, store: false, instructions, input: JSON.stringify(data),
            reasoning: { effort: reasoningEffort },
            max_output_tokens: Math.max(maxTokens, reasoningEffort === 'medium' ? 2400 : 1500),
            text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } },
          }),
        });
        if (!response.ok) throw new Error(`Model request returned HTTP ${response.status}.`);
        const { status, incomplete_details: incomplete, output, model, usage } = await response.json();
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

function claudeCliModel(telemetry) {
  return traceModel(async ({ schema, instructions, input, timeoutMs }, record) => {
    let stdout;
    try {
      ({ stdout } = await run('claude', [
        '-p', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
        '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
        '--system-prompt', instructions, '--', JSON.stringify(input),
      ], { timeout: timeoutMs, maxBuffer: 2_000_000 }));
    } catch {
      throw new Error('Claude CLI model call failed. Check that the CLI is installed, signed in, and reachable.');
    }
    const result = JSON.parse(stdout);
    const models = Object.keys(result.modelUsage || {});
    const usage = result.usage;
    record({
      responseModel: models.length === 1 ? models[0] : undefined,
      inputTokens: Number.isFinite(usage?.input_tokens)
        ? usage.input_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0)
        : undefined,
      outputTokens: usage?.output_tokens,
    });
    if (result.is_error || !result.structured_output) throw new Error('Claude CLI did not return structured output.');
    return result.structured_output;
  }, { telemetry, provider: 'anthropic' });
}

export function configuredModel(telemetry) {
  if (process.env.MODEL_PROVIDER === 'claude-cli') return claudeCliModel(telemetry);
  return process.env.OPENAI_MODEL === 'auto' ? openAIAutoModel({ telemetry }) : openAIModel({ telemetry });
}
