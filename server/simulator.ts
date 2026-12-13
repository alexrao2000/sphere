import { randomUUID } from 'node:crypto';
import type { Transaction } from '../shared/money.ts';

type SimulatedSale = Omit<Transaction, 'amountCents' | 'date'> & { amount: string };
type SimulatorOptions = {
  sample: () => readonly Transaction[] | Promise<readonly Transaction[]>;
  submit: (sale: SimulatedSale) => unknown;
  delay?: () => number;
  warn?: (message: string) => void;
};

export function createSimulator({ sample, submit, delay = () => 5000 + Math.floor(Math.random() * 10001), warn = console.warn }: SimulatorOptions) {
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let source: readonly Transaction[] = [];
  let index = 0;
  let generation = 0;

  function schedule() {
    timer = setTimeout(async () => {
      if (!running || !source.length) return;
      const outlier = ++index % 6 === 0;
      const sampleRows = outlier ? source.filter(row => row.region === 'West' && row.currency === 'USD') : source;
      const pool = sampleRows.length ? sampleRows : source;
      const row = pool[Math.floor(Math.random() * pool.length)];
      const factor = outlier ? 14 : 0.73 + Math.random() * 0.55;
      const cents = Math.min(100_000_000, Math.max(100, Math.round(row.amountCents * factor / 100) * 100));
      try {
        await submit({
          id: randomUUID(), customer: row.customer, amount: (cents / 100).toFixed(2),
          currency: row.currency, region: row.region, rep: row.rep, country: row.country,
        });
      } catch {
        warn('A simulated transaction could not be saved.');
      } finally {
        if (running && timer === current) schedule();
      }
    }, delay()).unref();
    const current = timer;
  }

  return {
    get running() { return running; },
    async setRunning(next: boolean) {
      if (next === running) return false;
      running = next;
      const current = ++generation;
      if (next) {
        try {
          const rows = await sample();
          if (current === generation) {
            source = rows;
            schedule();
          }
        } catch (error) {
          if (current === generation) running = false;
          throw error;
        }
      } else {
        clearTimeout(timer);
        timer = undefined;
      }
      return true;
    },
  };
}
