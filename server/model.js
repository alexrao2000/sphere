import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export function openAIModel({
  key = process.env.OPENAI_API_KEY,
  baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  name = process.env.OPENAI_MODEL || 'gpt-4o-mini',
  request = fetch,
} = {}) {
  if (!key && !process.env.OPENAI_BASE_URL) return null;
  return async ({ schemaName, schema, instructions, input, timeoutMs, maxTokens = 800 }) => {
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
    const { choices } = await response.json();
    const choice = choices?.[0];
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal || !choice.message?.content) {
      throw new Error('Model did not return a complete structured response.');
    }
    return JSON.parse(choice.message.content);
  };
}

function claudeCliModel() {
  return async ({ schema, instructions, input, timeoutMs }) => {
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
    if (result.is_error || !result.structured_output) throw new Error('Claude CLI did not return structured output.');
    return result.structured_output;
  };
}

export function configuredModel() {
  return process.env.MODEL_PROVIDER === 'claude-cli' ? claudeCliModel() : openAIModel();
}
