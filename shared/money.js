export const rates = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.74 };

export function usdCents(transaction) {
  return Math.round(transaction.amountCents * rates[transaction.currency]);
}
