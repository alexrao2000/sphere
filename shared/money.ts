export const rates = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.74 };
export type Currency = keyof typeof rates;

export const transactionAmountWholeDigits = 11;
export const transactionAmountLength = transactionAmountWholeDigits + 3;
export const transactionAmountPattern = `(?=.*[1-9])\\d{1,${transactionAmountWholeDigits}}(?:\\.\\d{1,2})?`;
export const maxTransactionAmountCents = 10 ** (transactionAmountWholeDigits + 2) - 1;
export const maxSalesFilterCents = Math.round(maxTransactionAmountCents * Math.max(...Object.values(rates))) + 1;
export const transactionAmountError = `Enter an amount from 0.01 to ${(maxTransactionAmountCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} with up to two decimal places.`;

export interface Transaction {
  id: string;
  customer: string;
  amountCents: number;
  currency: Currency;
  region: string;
  rep: string;
  date: string;
  country?: string | null;
}

export function usdCents(transaction: Pick<Transaction, 'amountCents' | 'currency'>) {
  return Math.round(transaction.amountCents * rates[transaction.currency]);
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
