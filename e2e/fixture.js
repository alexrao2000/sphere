import { createApp } from '../server/http.js';
import { scenario } from '../test-support/scenario.js';

const app = await createApp({
  clock: () => new Date('2026-12-10T18:00:00Z'),
  model: async ({ schemaName }) => {
    if (schemaName === 'sales_scenario') return scenario;
    if (schemaName === 'file_answer') return { answer: 'Atlas recorded **2,500** in revenue.' };
    return { action: 'open_transaction_form' };
  },
});
app.server.listen(4315, '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close());
