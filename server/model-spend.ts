const microsPerDollar = 1_000_000;
const spendWindowMs = 24 * 60 * 60 * 1000;

// Standard text rates in dollars per million tokens, numerically equal to microdollars per token.
type Rates = { input: number; output: number; cached: number; cacheWrite?: number };
export type ModelUsage = {
  cost?: number;
  input_tokens?: number;
  output_tokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
};
export interface SpendLedger {
  reserve(time: number, cutoff: number, limit: number, estimate: number): Promise<number | null>;
  settle(id: number, micros: number): Promise<unknown>;
}
export interface SpendMeter {
  reserve(estimate: number): Promise<(actual: number | undefined) => Promise<void>>;
}

const openAIRates: Record<string, Rates> = {
  'gpt-6-luna': { input: 0.1, output: 0.5, cached: 0.01, cacheWrite: 0.25 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5, cached: 0.075 },
  'gpt-4o-mini': { input: 0.15, output: 0.6, cached: 0.075 },
  'gpt-6.1-terra': { input: 1, output: 5, cached: 0.05, cacheWrite: 2.5 },
  'gpt-6.2-sol': { input: 2, output: 10, cached: 0.1, cacheWrite: 5 },
  'gpt-6.3-astra': { input: 8, output: 40, cached: 0.4, cacheWrite: 20 },
};
const fallbackRates: Rates = { input: 30, output: 180, cached: 30 };

export class ModelSpendLimitError extends Error {}

export function modelSpendMeter(ledger: SpendLedger, { limitUsd = 25, now = Date.now }: { limitUsd?: number | string; now?: () => number } = {}): SpendMeter {
  const dollars = Number(limitUsd);
  const limit = Math.round(dollars * microsPerDollar);
  if (String(limitUsd).trim() === '' || !Number.isSafeInteger(limit) || dollars < 0) {
    throw new Error('SPHERE_MODEL_SPEND_LIMIT_USD must be a nonnegative dollar amount.');
  }
  return {
    async reserve(micros: number) {
      const time = now();
      const id = await ledger.reserve(time, time - spendWindowMs, limit, micros);
      if (id === null) throw new ModelSpendLimitError('The model spending limit was reached.');
      return async actual => {
        if (typeof actual === 'number' && Number.isSafeInteger(actual) && actual >= 0) await ledger.settle(id, actual);
      };
    },
  };
}

function rateFor(name: string | undefined) {
  if (typeof name !== 'string') return fallbackRates;
  const match = Object.keys(openAIRates).find(model =>
    name === model || (name.startsWith(model + '-') && /^\d{4}-\d{2}-\d{2}$/.test(name.slice(model.length + 1))));
  return match ? openAIRates[match] : fallbackRates;
}

export function openAISpendReservation(model: string | undefined, body: string, maxOutputTokens: number) {
  const rates = rateFor(model);
  const input = Buffer.byteLength(body, 'utf8') + 512;
  return Math.ceil(input * (rates.cacheWrite ?? rates.input) + maxOutputTokens * rates.output);
}

export function openAIUsageMicros(model: string | undefined, usage: ModelUsage | undefined, customEndpoint: boolean) {
  if (customEndpoint && typeof usage?.cost === 'number' && usage.cost >= 0) {
    return Math.ceil(usage.cost * microsPerDollar);
  }
  const input = usage?.input_tokens ?? usage?.prompt_tokens;
  const output = usage?.output_tokens ?? usage?.completion_tokens;
  if (input === undefined || output === undefined || ![input, output].every(value => Number.isSafeInteger(value) && value >= 0)) return;
  const rates = rateFor(model);
  const details = usage?.input_tokens_details ?? usage?.prompt_tokens_details;
  const cached = Math.max(0, Math.min(input, details?.cached_tokens ?? 0));
  const written = Math.max(0, Math.min(input - cached, details?.cache_write_tokens ?? 0));
  return Math.ceil((input - cached - written) * rates.input + cached * rates.cached +
    written * (rates.cacheWrite ?? rates.input) + output * rates.output);
}

export function claudeSpendReservation(instructions: string, input: unknown, maxOutputTokens = 1_800) {
  return 250_000 + openAISpendReservation(undefined, instructions + JSON.stringify(input), maxOutputTokens);
}

export function claudeUsageMicros(result: { total_cost_usd?: number } | undefined) {
  const cost = result?.total_cost_usd;
  if (typeof cost === 'number' && cost >= 0) return Math.ceil(cost * microsPerDollar);
}
