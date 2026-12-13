import { makeExploration } from '../server/exploration.ts';
import { createApp } from '../test-support/database.js';
import { scenario } from '../test-support/scenario.ts';

const app = await createApp({
  clock: () => new Date('2026-12-10T18:00:00Z'),
  model: async ({ schemaName, input }) => {
    if (schemaName === 'sales_scenario') return scenario;
    if (schemaName === 'conversation_title' && input.message.startsWith('List me some revenue and deals')) {
      return { title: 'Revenue and deals over three months' };
    }
    if (schemaName === 'file_answer') return { answer: 'Atlas recorded **2,500** in revenue.' };
    if (schemaName === 'conversation_reply' && input.draft) {
      if (input.query === 'The buyer is Pine Ledger.') throw new Error('The fixture model is unavailable.');
      if (input.query === 'Is that saved yet?') return {
        status: 'draft_answer', message: 'The draft is still open. Select Save transaction to record it.',
      };
      if (input.query === "What's going on?") return { status: 'sales_query', message: null };
      if (/walk me through|fill out the form/i.test(input.query)) return { status: 'draft_guidance', values: {} };
      if (input.query === 'Northwest') return { status: 'transaction_draft',
        values: input.validationIssues ? { region: 'West' } : {} };
      const values = {
        "It's for Northlake Port Authority.": { customer: 'Northlake Port Authority' },
        'It was 2.25k euros, West.': { amount: '2250.00', currency: 'EUR', region: 'West' },
        'John Smith.': { rep: 'John Smith' },
        'harborline analytics': { customer: 'harborline analytics' },
        '500 USD': { amount: '500.00', currency: 'USD' },
        'Change the amount to $750': { amount: '750.00' },
      }[input.query] ?? {};
      return { status: 'transaction_draft', values };
    }
    if (schemaName === 'sales_filters' && input.explorationRequested) {
      const plan = makeExploration([{ groupBy: ['customer'], sortBy: 'revenue', limit: 3 }]);
      plan.calculations = [{ operation: 'share', left: { query: 0, row: 'shown', metric: 'revenue' },
        right: { query: 0, row: null, metric: 'revenue' } }];
      return { action: 'explore', scope: 'new', exploration: plan };
    }
    return { action: 'open_transaction_form' };
  },
});
app.server.listen(Number(process.env.SPHERE_TEST_PORT || 4315), '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close());
