export const rates = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.74 };
export type Currency = keyof typeof rates;

export const transactionAmountWholeDigits = 11;
export const transactionAmountLength = transactionAmountWholeDigits + 3;
export const transactionAmountPattern = `(?=.*[1-9])\\d{1,${transactionAmountWholeDigits}}(?:\\.\\d{1,2})?`;
export const maxTransactionAmountCents = 10 ** (transactionAmountWholeDigits + 2) - 1;
export const maxSalesFilterCents = Number.MAX_SAFE_INTEGER - 1;
export const transactionAmountError = `Enter an amount from 0.01 to ${(maxTransactionAmountCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} with up to two decimal places.`;

export type ConversionSource = 'identity' | 'demo-fixed' | 'frankfurter' | 'frankfurter-cache';
export type ExchangeQuote = { rate: number; timestamp: string; source: ConversionSource };

export interface Transaction {
  id: string;
  customer: string;
  amountCents: number;
  currency: Currency;
  usdAmountCents?: number;
  conversionRate?: number;
  conversionTimestamp?: string;
  conversionSource?: ConversionSource;
  region: string;
  rep: string;
  date: string;
  country?: string | null;
}

export type RecordedTransaction = Transaction & Required<Pick<Transaction, 'usdAmountCents' | 'conversionRate' | 'conversionTimestamp' | 'conversionSource'>>;

export function demoQuote(currency: Currency, timestamp: string): ExchangeQuote {
  return { rate: rates[currency], timestamp, source: currency === 'USD' ? 'identity' : 'demo-fixed' };
}

export function convertedCents(amountCents: number, rate: number) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0 || !Number.isFinite(rate) || rate <= 0) throw new Error('Invalid conversion amount or rate.');
  const scale = 1_000_000_000_000n;
  const units = BigInt(Math.round(rate * Number(scale)));
  const cents = Number((BigInt(amountCents) * units + scale / 2n) / scale);
  if (!units || !Number.isSafeInteger(cents)) throw new Error('The converted amount is outside the supported range.');
  return cents;
}

export function recordConversion(transaction: Transaction, quote: ExchangeQuote): RecordedTransaction {
  const rate = Math.round(quote.rate * 1e12) / 1e12;
  return { ...transaction, usdAmountCents: convertedCents(transaction.amountCents, rate), conversionRate: rate,
    conversionTimestamp: quote.timestamp, conversionSource: quote.source };
}

export function recordedQuote(transaction: Transaction): ExchangeQuote {
  return transaction.conversionRate != null && transaction.conversionTimestamp && transaction.conversionSource
    ? { rate: transaction.conversionRate, timestamp: transaction.conversionTimestamp, source: transaction.conversionSource }
    : demoQuote(transaction.currency, transaction.date);
}

export function recordedTransaction(transaction: Transaction): RecordedTransaction {
  if (transaction.usdAmountCents != null && transaction.conversionRate != null && transaction.conversionTimestamp && transaction.conversionSource) {
    return transaction as RecordedTransaction;
  }
  return recordConversion(transaction, recordedQuote(transaction));
}

export function usdCents(transaction: Pick<Transaction, 'amountCents' | 'currency' | 'usdAmountCents' | 'conversionRate'>) {
  return transaction.usdAmountCents ?? convertedCents(transaction.amountCents, transaction.conversionRate ?? rates[transaction.currency]);
}

export function salesMetrics(transactions: readonly Transaction[], useNative = false) {
  let revenueCents = 0;
  let largestCents = 0;
  const activeReps = new Set<string>();
  const customers = new Map<string, number>();
  for (const row of transactions) {
    const cents = useNative ? row.amountCents : usdCents(row);
    revenueCents += cents;
    largestCents = Math.max(largestCents, cents);
    activeReps.add(row.rep);
    const customer = row.customer.toLowerCase();
    customers.set(customer, (customers.get(customer) ?? 0) + 1);
  }
  return {
    revenueCents,
    count: transactions.length,
    averageCents: transactions.length ? Math.round(revenueCents / transactions.length) : 0,
    largestCents,
    activeReps: activeReps.size,
    repeatCustomers: [...customers.values()].filter(count => count > 1).length,
  };
}
