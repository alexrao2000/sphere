export const rates = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.74 };

export function usdCents(transaction) {
  return Math.round(transaction.amountCents * rates[transaction.currency]);
}

export function salesMetrics(transactions) {
  let revenueCents = 0;
  let largestCents = 0;
  const activeReps = new Set();
  const customers = new Map();
  for (const row of transactions) {
    const cents = usdCents(row);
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
