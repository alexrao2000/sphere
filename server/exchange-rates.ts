import { demoQuote, rates, type Currency, type ExchangeQuote } from '../shared/money.ts';
import { isIsoDay } from '../shared/dates.ts';
import { RequestError } from './request-error.ts';

export type CachedRate = { currency: Currency; rate: number; observedAt: string; fetchedAt: number };
export type ExchangeRateStore = {
  exchangeRates: (date: string) => Promise<CachedRate[]>;
  priorExchangeRate: (currency: Currency, date: string) => Promise<CachedRate | undefined>;
  saveExchangeRates: (date: string, quotes: CachedRate[]) => Promise<unknown>;
};
export type ExchangeRates = (currency: Currency, at: string) => Promise<ExchangeQuote>;

const currencies = (Object.keys(rates) as Currency[]).filter(currency => currency !== 'USD');
const refreshMs = 60 * 60 * 1000;
const unavailable = () => new RequestError(503, 'Exchange rates are temporarily unavailable. Try saving the transaction again shortly.');

export function createExchangeRates(store: ExchangeRateStore, {
  mode = 'demo', request = fetch, clock = () => Date.now(),
}: { mode?: 'demo' | 'reference'; request?: typeof fetch; clock?: () => number } = {}): ExchangeRates {
  const pending = new Map<string, Promise<CachedRate[]>>();

  async function refresh(date: string) {
    const existing = pending.get(date);
    if (existing) return existing;
    const task = Promise.resolve().then(async () => {
      try {
        const url = new URL('https://api.frankfurter.dev/v2/rates');
        url.search = new URLSearchParams({ date, base: 'USD', quotes: currencies.join(',') }).toString();
        const response = await request(url, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw unavailable();
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw unavailable();
        const fetchedAt = clock();
        const quotes = currencies.flatMap(currency => {
          const row = data.find(value => value?.base === 'USD' && value?.quote === currency);
          if (!row || !isIsoDay(row.date) || row.date > date || typeof row.rate !== 'number' || !Number.isFinite(row.rate) || row.rate <= 0) return [];
          const rate = Math.round(1 / row.rate * 1e12) / 1e12;
          return rate > 0 && Number.isFinite(rate) ? [{ currency, rate, observedAt: `${row.date}T00:00:00.000Z`, fetchedAt }] : [];
        });
        if (!quotes.length) throw unavailable();
        await store.saveExchangeRates(date, quotes);
        return quotes;
      } finally {
        pending.delete(date);
      }
    });
    pending.set(date, task);
    return task;
  }

  return async (currency, at) => {
    if (mode === 'demo' || currency === 'USD') return demoQuote(currency, at);
    const date = at.slice(0, 10);
    const cached = (await store.exchangeRates(date)).find(quote => quote.currency === currency);
    const historical = date < new Date(clock()).toISOString().slice(0, 10);
    if (cached && (historical || clock() - cached.fetchedAt < refreshMs)) {
      return { rate: cached.rate, timestamp: cached.observedAt, source: 'frankfurter' };
    }
    try {
      const quote = (await refresh(date)).find(value => value.currency === currency);
      if (quote) return { rate: quote.rate, timestamp: quote.observedAt, source: 'frankfurter' };
    } catch { /* The saved observation is usable even when refreshing fails. */ }
    const fallback = cached ?? await store.priorExchangeRate(currency, date);
    if (!fallback) throw unavailable();
    return { rate: fallback.rate, timestamp: fallback.observedAt, source: 'frankfurter-cache' };
  };
}
