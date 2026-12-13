import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const button = (page, name) => page.getByRole('button', { name, exact: true });

async function open(page, path = '/') {
  await page.goto(path);
  await expect(page.locator('#table-summary')).toContainText(/\d+ (?:matching )?transactions/);
  const firstVisit = await page.evaluate(() => !localStorage.getItem('salesroom.tourSeen'));
  if (firstVisit) await button(page, 'Dismiss tour').click();
}

test('the popover retracts into the launcher at its dragged position', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  const launcher = button(page, 'Open Julie');
  const original = await launcher.boundingBox();
  await launcher.press('ArrowLeft');
  await launcher.press('ArrowUp');
  await launcher.evaluate(node => node.addEventListener('click', () => {
    const panel = document.getElementById('assistant');
    const motion = panel.getAnimations()[0];
    motion.pause();
    motion.currentTime = 0;
    const { opacity, backdropFilter } = getComputedStyle(panel);
    motion.finish();
    window.chatOpening = { opacity, backdropFilter, settledOpacity: getComputedStyle(panel).opacity };
  }, { once: true }));
  await launcher.click();
  const opening = await page.evaluate(() => window.chatOpening);
  expect(opening.opacity).toBe('0');
  expect(opening.settledOpacity).toBe('1');
  expect(opening.backdropFilter).toContain('blur(');
  const header = page.locator('#chat-popover .assistant-header');
  const box = await header.boundingBox();
  await page.mouse.move(box.x + 50, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 62, box.y + box.height / 2 - 37, { steps: 8 });
  await page.mouse.up();

  const close = button(page, 'Close chat');
  await close.evaluate(node => node.addEventListener('click', () => {
    const popover = node.closest('#chat-popover');
    const retract = popover.getAnimations()[0];
    const measure = () => {
      const { x, y, width, height } = popover.getBoundingClientRect();
      return { x, y, width, height, opacity: Number(getComputedStyle(popover).opacity) };
    };
    retract.pause();
    retract.currentTime = 0;
    const start = measure();
    retract.currentTime = retract.effect.getTiming().duration;
    window.retraction = { start, end: measure() };
    retract.finish();
  }, { once: true }));
  await close.click();
  await expect(launcher).toBeFocused();
  const landed = await launcher.boundingBox();
  const { start, end } = await page.evaluate(() => window.retraction);
  expect(start.width).toBeGreaterThan(end.width);
  expect(end.opacity).toBe(1);
  expect(landed.x).toBeLessThan(original.x - 60);
  expect(landed.y).toBeLessThan(original.y - 30);
  for (const key of ['x', 'y', 'width', 'height']) expect(end[key]).toBeCloseTo(landed[key], 1);
  await launcher.click();
  await expect(page.locator('#chat-popover')).toBeVisible();
});

test('the clear filters icon follows the active chips and clears every filter', async ({ page }) => {
  await open(page, '/?view=transactions&region=West&rep=John+Smith');
  const row = page.getByRole('group', { name: 'Active transaction filters' });
  const clear = button(row, 'Clear filters');
  const chip = row.getByRole('button', { name: /^Remove filter Region/ });
  await expect(row.getByRole('button', { name: /^Remove filter/ })).toHaveCount(2);
  await expect(clear.locator('svg')).toBeVisible();
  await expect(clear).toHaveText('');
  const [chipBox, iconBox] = await Promise.all([chip.boundingBox(), clear.boundingBox()]);
  expect(iconBox.x).toBeGreaterThanOrEqual(chipBox.x + chipBox.width);
  expect(Math.abs(chipBox.y + chipBox.height / 2 - iconBox.y - iconBox.height / 2)).toBeLessThan(1);
  await clear.click();
  await expect(row).toBeHidden();
  await expect(page.locator('#table-summary')).toHaveText(/^\d+ transactions$/);
  await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeFocused();
});

test('Julie discloses confidence and remembers a correction in a fresh chat after reload', async ({ page }) => {
  await open(page);
  await button(page, 'Open Julie').click();
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const replies = page.locator('.agent-message');
  async function ask(message) {
    await input.fill(message);
    await input.press('Enter');
  }
  await ask('Show me John’s deals in West');
  const clarification = replies.last();
  await expect(clarification.getByText('Low confidence')).toBeVisible();
  await expect(clarification.getByText('I’m reading this as')).toBeVisible();
  await expect(clarification.locator('.reply-interpretation')).toHaveText('Region · West');
  await expect(page.getByRole('group', { name: 'Active transaction filters' })).toBeHidden();
  await button(page, 'John Doe').click();
  await expect(replies.last().locator('.reply-interpretation')).toContainText('John Doe');
  await ask('No, I meant John Smith not John Doe');
  await expect(replies.last()).toContainText('I’ll remember that john means John Smith.');
  await expect(page.getByRole('group', { name: 'Active transaction filters' })).toContainText('John Smith');

  await page.reload();
  await button(page, 'Open Julie').click();
  await button(page, 'New chat').click();
  await ask('Show me John’s deals');
  const learned = replies.last();
  await expect(learned.getByText('High confidence')).toBeVisible();
  await expect(learned.locator('.reply-interpretation')).toHaveText('Rep · John Smith');
  await expect(button(page, 'John Doe')).toHaveCount(0);
  await button(page, 'New chat').click();
  await ask('What trends are happening rn?');
  const trend = replies.last();
  await expect(trend.locator('.reply-interpretation')).toBeEmpty();
  await trend.locator('.decision-trace summary').click();
  await expect(trend.getByRole('region', { name: 'Interpreted scope' })).toContainText('Compare revenue, deal count, and average deal size');
  await expect(trend.locator('.reply-text')).toContainText('Current Period Transactions');
  expect((await trend.locator('.trace-scope').boundingBox()).y).toBeLessThan((await trend.locator('.reply-text').boundingBox()).y);
});

test('a saved sale delivers an unsolicited alert to an empty chat and links to the deal', async ({ page }) => {
  await open(page, '/chat');
  await expect(page.getByRole('textbox', { name: 'Ask about your sales' })).toBeVisible();
  await expect(page.locator('#chat-transcript .user-message')).toHaveCount(0);

  const writer = await page.context().newPage();
  await open(writer);
  await button(writer, 'Open Julie').click();
  const input = writer.getByRole('textbox', { name: 'Ask about your sales' });
  await input.fill('Record a $500,000 USD deal with Drift Browser Fixture in East, closed by John Doe.');
  await input.press('Enter');
  const form = writer.getByRole('form', { name: 'New transaction' });
  const receipt = writer.locator('.agent-message .reply-text').getByText('I saved the transaction.', { exact: true });
  await expect(receipt).toHaveCount(0);
  await form.getByRole('button', { name: 'Save transaction' }).click();
  await expect(writer.getByText('Transaction Saved', { exact: true })).toBeVisible();
  await expect(receipt).toHaveCount(1);
  await expect(receipt).toBeInViewport();
  await expect(writer.locator('.reply-text').getByText(/This deal raised the average for East deals in USD/)).toHaveCount(1);
  await expect(writer.getByRole('article', { name: 'Live insight' }).filter({ hasText: 'Drift Browser Fixture' })).toHaveCount(0);
  await writer.reload();
  await button(writer, 'Open Julie').click();
  await expect(receipt).toHaveCount(1);
  await expect(writer.locator('.reply-text').getByText(/This deal raised the average for East deals in USD/)).toHaveCount(1);
  const insight = page.getByRole('article', { name: 'Live insight' }).filter({ hasText: 'Drift Browser Fixture' });
  await expect(insight).toContainText(/Average deal size in East rose \d/);
  await expect(insight).toContainText('crossed the 15% alert threshold');
  await expect(insight).toContainText('recent deals in that region and currency');
  await expect(page.locator('#chat-transcript .user-message')).toHaveCount(0);
  await insight.getByRole('link', { name: 'View the triggering transaction' }).click();
  await expect(page.locator('#table-summary')).toContainText('1 matching transactions');
  await expect(page.locator('#transaction-rows tr')).toHaveCount(1);
  await expect(page.locator('#transaction-rows tr')).toContainText('Drift Browser Fixture');
});

test('the manual form keeps its draft after reload and returns a sales observation on save', async ({ page }) => {
  await open(page);
  await button(page, 'Open Julie').click();
  await button(page, 'New chat').click();
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  await input.fill('Hi');
  await input.press('Enter');
  await expect(page.getByRole('log').getByText('Hey! What can I help you with?', { exact: true })).toBeVisible();

  const history = async () => (await page.request.get('/api/chat/history')).json();
  await expect.poll(async () => {
    const saved = await history();
    return saved.threads.find(thread => thread.id === saved.active)?.entries[0]?.message;
  }).toBe('Hi');
  const baseline = await history();
  const original = baseline.active;
  const threadIds = baseline.threads.map(thread => thread.id).sort();

  await button(page, 'Close chat').click();
  await button(page, 'New transaction').click();
  const form = page.locator('#chat-popover').getByRole('form', { name: 'New transaction' });
  const customer = form.getByRole('textbox', { name: 'Client Name' });
  await expect(customer).toBeFocused();
  await expect(page.locator('.user-message')).toHaveCount(0);
  expect((await history()).threads.map(thread => thread.id).sort()).toEqual(threadIds);

  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.user-message')).toHaveText('Hi');
  expect((await history()).threads.map(thread => thread.id).sort()).toEqual(threadIds);

  await button(page, 'New transaction').click();
  await customer.fill('Draft customer');
  await expect.poll(async () => {
    const saved = await history();
    return saved.threads.find(thread => thread.id === saved.active)?.entries[0]?.values?.customer;
  }).toBe('Draft customer');
  const saved = await history();
  expect(saved.threads).toHaveLength(threadIds.length + 1);
  expect(saved.active).not.toBe(original);
  expect(saved.threads.find(thread => thread.id === original).entries).not.toContainEqual(expect.objectContaining({ tool: 'open_transaction_form' }));
  await page.reload();
  await button(page, 'Open Julie').click();
  await expect(customer).toHaveValue('Draft customer');
  await form.getByRole('textbox', { name: 'Amount' }).fill('1500.00');
  await form.locator('select[name=region]').selectOption('East', { force: true });
  await form.locator('select[name=rep]').selectOption('John Doe', { force: true });
  await form.getByRole('button', { name: 'Save transaction' }).click();
  await expect(page.getByText('I saved the transaction.', { exact: true })).toBeVisible();
  await expect(page.locator('.reply-text').getByText(/average for East deals in USD/)).toBeVisible();
});

test('the chat shortcut opens a form that saves manually after model assistance fails', { tag: '@ui-regression' }, async ({ page }) => {
  await open(page, '/chat');
  const chatRequests = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/chat') chatRequests.push(request);
  });

  await button(page, 'I’d like to log a new transaction.').click();
  const form = page.getByRole('form', { name: 'New transaction' });
  const client = form.getByRole('textbox', { name: 'Client Name' });
  await expect(client).toBeFocused();
  expect(chatRequests).toHaveLength(0);

  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('The buyer is Pine Ledger.');
  await composer.press('Enter');
  await expect(page.getByRole('log').getByText(/I couldn’t answer that right now/)).toBeVisible();
  await expect(form).toHaveCount(1);
  await expect(client).toHaveValue('');
  expect(chatRequests).toHaveLength(1);

  await client.fill('Pine Ledger');
  await form.getByRole('textbox', { name: 'Amount' }).fill('2400.00');
  await form.locator('select[name=region]').selectOption('East', { force: true });
  await form.locator('select[name=rep]').selectOption('John Doe', { force: true });
  await button(page, 'Save transaction').click();
  await expect(page.getByText('Transaction Saved', { exact: true })).toBeVisible();

  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  expect(snapshot.transactions.filter(row => row.customer === 'Pine Ledger')).toEqual([
    expect.objectContaining({ amountCents: 240000, currency: 'USD', region: 'East', rep: 'John Doe' }),
  ]);
  expect(chatRequests).toHaveLength(1);
});

test('Julie fills a single transaction draft in chat and shows an observation after save', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, '/chat');
  const before = await (await request.get('/api/snapshot')).json();
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const transcript = page.getByRole('log', { name: 'Assistant conversation' });
  const form = page.getByRole('form', { name: 'New transaction' });
  const customer = form.getByRole('textbox', { name: 'Client Name' });
  const ask = async message => {
    await input.fill(message);
    await input.press('Enter');
  };

  await ask('Record a deal with Beacon Ridge.');
  await expect(customer).toHaveValue('Beacon Ridge');
  await expect(transcript.getByText(/What was the amount and currency\? You can tell me here or fill in the form below/)).toBeInViewport();
  await customer.fill('Beacon Ridge Europe');
  await ask('Can you walk me through it I dont want to fill out a form?');
  await expect(transcript.getByText('What was the amount and currency?', { exact: true })).toBeVisible();
  await ask('It was 2.25k euros, West.');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('2250.00');
  await expect(form.locator('[name=currency]')).toHaveValue('EUR');
  await expect(form.locator('[name=region]')).toHaveValue('West');
  await ask('John Smith.');
  await expect(form.locator('[name=rep]')).toHaveValue('John Smith');
  await expect(customer).toHaveValue('Beacon Ridge Europe');
  await expect(form).toHaveCount(1);
  await expect(transcript.getByText(/The draft is ready/)).toBeVisible();
  expect((await (await request.get('/api/snapshot')).json()).transactions.length).toBe(before.transactions.length);

  await ask('Save it for me');
  await expect(transcript.getByText('Draft Moved Below', { exact: true })).toBeVisible();
  await expect(form).toHaveCount(1);
  await expect(customer).toHaveValue('Beacon Ridge Europe');
  await expect(form.getByRole('button', { name: 'Save transaction' })).toBeInViewport();
  expect((await (await request.get('/api/snapshot')).json()).transactions.length).toBe(before.transactions.length);
  await expect.poll(async () => {
    const saved = await page.request.get('/api/chat/history').then(response => response.json());
    const thread = saved.threads.find(thread => thread.id === saved.active);
    return thread?.entries.some(entry => entry?.status === 'moved') &&
      thread.entries.filter(entry => entry?.tool === 'open_transaction_form' && !entry.status).length === 1;
  }).toBe(true);
  await page.reload();
  await expect(form).toHaveCount(1);
  await expect(customer).toHaveValue('Beacon Ridge Europe');
  await form.getByRole('button', { name: 'Save transaction' }).click();
  await expect(page.getByText('Transaction Saved', { exact: true })).toBeVisible();
  await expect(transcript.getByText('I saved the transaction.', { exact: true })).toBeVisible();
  await expect(transcript.getByText(/(?:average for West deals in EUR|first West deal in EUR)/)).toBeVisible();
  await expect.poll(async () => (await (await request.get('/api/snapshot')).json()).transactions.length).toBe(before.transactions.length + 1);
  await transcript.getByRole('button', { name: 'Undo creation' }).click();
  await expect(transcript.getByText('Change undone', { exact: true })).toBeVisible();
  await expect.poll(async () => (await (await request.get('/api/snapshot')).json()).transactions.length).toBe(before.transactions.length);
});

test('Julie requires approval for recorded edits and deletes and offers undo in the history', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/chat');
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const source = (await (await request.get('/api/snapshot')).json()).transactions[0];
  const current = async () => (await (await request.get('/api/snapshot')).json()).transactions.find(row => row.id === source.id);
  const ask = async message => {
    await input.fill(message);
    await input.press('Enter');
  };
  await ask(`Change the amount on the latest deal for ${source.customer} to 850`);
  const edit = page.getByRole('region', { name: 'Transaction edit' });
  await expect(edit).toContainText('Before');
  await expect(edit).toContainText('After');
  expect(await current()).toEqual(source);
  await edit.getByRole('button', { name: 'Apply edit' }).click();
  await expect(edit.getByRole('status')).toHaveText('Change applied');
  expect((await current()).amountCents).toBe(85_000);

  await ask(`Delete the latest deal for ${source.customer}`);
  const deletion = page.getByRole('region', { name: 'Transaction deletion' });
  await expect(deletion).toContainText(source.customer);
  expect((await current()).amountCents).toBe(85_000);
  await deletion.getByRole('button', { name: 'Delete transaction' }).click();
  await expect(deletion.getByRole('status')).toHaveText('Change applied');
  expect(await current()).toBeUndefined();

  await ask('Undo my last change');
  const undo = page.getByRole('region', { name: 'Undo transaction deletion' });
  await expect(undo).toContainText('Restores the deleted transaction');
  expect(await current()).toBeUndefined();
  await undo.getByRole('button', { name: 'Undo deletion' }).click();
  await expect(undo).toHaveCount(0);
  expect((await current()).amountCents).toBe(85_000);
  await ask('What changes can I undo?');
  const history = page.getByRole('list', { name: 'Transaction change history' });
  await expect(history).toContainText('Undo');
  expect(await history.evaluate(list => list.scrollWidth <= list.clientWidth)).toBe(true);
  await history.getByRole('button', { name: 'Undo edit' }).click();
  await expect(history.getByRole('button', { name: 'Undo edit' })).toHaveCount(0);
  expect(await current()).toEqual(source);
});

test('Julie accepts Yes for the reviewed save, edit, delete, and undo', async ({ page, request }) => {
  await open(page, '/chat');
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const transcript = page.getByRole('log', { name: 'Assistant conversation' });
  const form = page.getByRole('form', { name: 'New transaction' });
  const customer = 'Typed Approval Browser Fixture';
  const row = async () => (await (await request.get('/api/snapshot')).json()).transactions.find(item => item.customer === customer);
  async function ask(message) {
    await input.fill(message);
    await input.press('Enter');
  }

  await ask(`Record a deal with ${customer}.`);
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toHaveValue(customer);
  await ask('It was 2.25k euros, West.');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('2250.00');
  await ask('John Smith.');
  await expect(form.locator('select[name=rep]')).toHaveValue('John Smith');
  await ask('Save it for me');
  await expect(transcript.getByText(/Reply Yes to save it as shown/)).toBeVisible();
  expect(await row()).toBeUndefined();
  await expect.poll(async () => {
    const saved = await page.request.get('/api/chat/history').then(response => response.json());
    return saved.threads.find(thread => thread.id === saved.active)?.entries.at(-1)?.approvalId;
  }).toBeTruthy();
  await page.reload();
  await expect(transcript.getByText(/Reply Yes to save it as shown/)).toBeVisible();
  await ask('Yes');
  await expect(transcript.getByText('I saved the transaction.', { exact: true })).toBeVisible();
  await expect(form).toHaveCount(0);
  expect((await row()).amountCents).toBe(225_000);

  await ask(`Change the amount on the latest deal for ${customer} to 850`);
  const edit = page.getByRole('region', { name: 'Transaction edit' });
  await expect(edit.getByText('You can also reply Yes to confirm.')).toBeVisible();
  expect((await row()).amountCents).toBe(225_000);
  await ask('Yes');
  await expect(edit.getByRole('status').last()).toHaveText('Change applied');
  expect((await row()).amountCents).toBe(85_000);
  await ask(`Delete the latest deal for ${customer}`);
  const deletion = page.getByRole('region', { name: 'Transaction deletion' });
  await expect(deletion.getByText('You can also reply Yes to confirm.')).toBeVisible();
  expect((await row()).amountCents).toBe(85_000);
  await ask('Yes');
  await expect(deletion.getByRole('status').last()).toHaveText('Change applied');
  expect(await row()).toBeUndefined();
  await ask('Undo my last change');
  const undo = page.getByRole('region', { name: 'Undo transaction deletion' });
  await expect(undo.getByText('You can also reply Yes to confirm.')).toBeVisible();
  expect(await row()).toBeUndefined();
  await ask('Yes');
  await expect(deletion.getByRole('status').last()).toHaveText('Change undone');
  expect((await row()).amountCents).toBe(85_000);

  for (const action of ['edit', 'creation']) {
    await ask(`Undo my last ${action}`);
    await expect(page.getByRole('region', { name: `Undo transaction ${action}` })).toBeVisible();
    await ask('Yes');
    await expect(page.getByRole('region', { name: `Undo transaction ${action}` })).toHaveCount(0);
  }
  expect(await row()).toBeUndefined();
});

test('saved transaction cards reconcile an undo completed elsewhere', async ({ page }) => {
  await open(page, '/chat');
  const scope = randomUUID(), id = randomUUID();
  const sale = await page.request.post('/api/chat/transactions', {
    data: { scope, id, customer: 'Reconciled Receipt Fixture', amount: '2.00', currency: 'USD',
      region: 'East', rep: 'John Doe', country: 'United States' },
  });
  expect(sale.ok()).toBe(true);
  const { transaction, change } = await sale.json();
  const thread = () => ({
    id: randomUUID(), greeting: 'Hi', draft: [], latestChoice: null, updatedAt: Date.now(),
    entries: [
      { kind: 'tool', tool: 'open_transaction_form', message: 'Review the draft.', status: 'saved', transaction },
      { kind: 'note', message: 'I saved the transaction.', sandboxPlan: { ...change, status: 'applied' } },
    ],
  });
  const first = thread(), old = thread();
  await page.request.post('/api/chat/history', { data: { active: first.id, threads: [first, old] } });
  await page.request.patch('/api/chat/history', { data: { active: first.id } });
  await page.reload();
  const saved = page.locator('.transaction-result');
  const card = page.getByRole('region', { name: 'Transaction Creation', exact: true });
  const undo = card.getByRole('button', { name: 'Undo Creation', exact: true });
  await expect(saved).toContainText('Transaction Saved');
  await expect(card).toBeVisible();
  await expect(undo).toBeVisible();
  await expect(undo).toHaveText('');
  await expect(undo).toHaveAttribute('data-tooltip', 'Undo Creation');
  await expect(card.locator('.transaction-metadata svg')).toHaveCount(5);
  await expect(saved.locator('.transaction-metadata svg')).toHaveCount(5);
  await expect(card.locator('.transaction-metadata')).not.toContainText('·');
  const [savedBox, cardBox] = await Promise.all([saved.boundingBox(), card.boundingBox()]);
  expect(Math.abs(savedBox.x - cardBox.x)).toBeLessThan(1);
  expect(Math.abs(savedBox.width - cardBox.width)).toBeLessThan(1);

  const changedElsewhere = await page.request.post('/api/chat/transaction-change', {
    data: { scope, planId: id, decision: 'undo' },
  });
  expect(changedElsewhere.ok()).toBe(true);
  await page.route('**/api/chat/transaction-change', async route => {
    if (route.request().postDataJSON().decision !== 'undo') return route.continue();
    await route.fulfill({ status: 500, json: { error: 'Private transport failure' } });
  });
  await undo.click();
  await expect(card.getByRole('status')).toHaveText('This change was already undone.');
  await expect(undo).toHaveCount(0);
  await expect(saved).toContainText('Transaction Undone');
  await expect(page.getByText('Private transport failure')).toHaveCount(0);

  await page.request.patch('/api/chat/history', { data: { active: old.id } });
  await page.reload();
  await expect(card.getByRole('status')).toHaveText('Change undone');
  await expect(saved).toContainText('Transaction Undone');
  await expect(undo).toHaveCount(0);
});

test('the Transaction Page link opens a complete entry form', async ({ page }) => {
  await open(page, '/transactions/new');
  const form = page.getByRole('form', { name: 'New transaction' });
  await expect(form).toBeVisible();
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toBeVisible();
  await expect(form.getByRole('textbox', { name: 'Amount' })).toBeVisible();
  await expect(form.getByRole('button', { name: /^Currency:/ })).toBeVisible();
  await expect(form.getByRole('button', { name: /^Region:/ })).toBeVisible();
  await expect(form.getByRole('button', { name: /^Sales Rep:/i })).toBeVisible();
});

test('Julie clarifies a country in the transaction form and remembers it in a fresh chat', async ({ page }) => {
  await open(page, '/chat');
  const transcript = page.getByRole('log', { name: 'Assistant conversation' });
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const form = page.getByRole('form', { name: 'New transaction' });
  const country = form.locator('select[name=country]');
  const region = form.locator('select[name=region]');
  async function ask(message) {
    await input.fill(message);
    await input.press('Enter');
  }
  await ask('Record a transaction.');
  await expect(form).toBeVisible();
  await ask('Help');
  await expect(transcript.getByText(/The transaction form is open.*Who is the client\?/)).toBeVisible();
  await expect(form).toHaveCount(1);
  await ask('harborline analytics');
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toHaveValue('Harborline Analytics');
  await expect(transcript.getByText('Got it. The client is Harborline Analytics.', { exact: false })).toBeVisible();
  await ask('500 USD');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('500.00');
  await ask('america');
  await expect(transcript.getByText(/do you mean the United States\?/)).toBeVisible();
  await expect(country).toHaveValue('');
  await expect(region).toHaveValue('');
  await ask('yes');
  await expect(country).toHaveValue('United States');
  await expect(region).toHaveValue('');
  await expect(transcript.getByText(/remember that “America” means United States/)).toBeVisible();
  await ask('Northwest');
  await expect(region).toHaveValue('West');
  await expect(transcript.getByText(/I set the sales territory to West.*Who was the sales rep/)).toBeVisible();
  await ask('Change the amount to $750');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('750.00');
  await expect(country).toHaveValue('United States');
  await ask('Is that saved yet?');
  await expect(transcript.getByText(/The draft is still open/)).toBeVisible();
  await expect(form).toHaveCount(1);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await button(page, 'New chat').click();
  await ask('Record a deal with Alder Port in America.');
  await expect(country).toHaveValue('United States');
  await expect(transcript.getByText(/do you mean the United States\?/)).toHaveCount(0);
});

test('Julie reads a short client reply against a restored blank transaction form', async ({ page }) => {
  const id = randomUUID();
  const thread = { id, greeting: 'Hi', draft: [], latestChoice: null, updatedAt: Date.now(),
    entries: [{ kind: 'tool', tool: 'open_transaction_form', message: 'Enter the deal details below.' }] };
  const history = await page.request.post('/api/chat/history', { data: { active: id, threads: [thread] } });
  expect(history.ok()).toBe(true);
  await open(page, '/chat');
  await page.route('**/api/chat', route => {
    const data = route.request().postDataJSON();
    expect(data.transactionDraft).toEqual({ currency: 'USD' });
    delete data.transactionDraft;
    return route.continue({ postData: JSON.stringify(data) });
  });
  const form = page.getByRole('form', { name: 'New transaction' });
  const customer = form.getByRole('textbox', { name: 'Client Name' });
  await expect(customer).toHaveValue('');
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  await input.fill("It's for Northlake Port Authority.");
  const reply = page.waitForResponse(response => new URL(response.url()).pathname === '/api/chat' && response.request().method() === 'POST');
  await input.press('Enter');
  const frames = await (await reply).text();
  const done = frames.split('\n\n').find(frame => frame.startsWith('event: done\n'));
  expect(done, frames.slice(-1200)).toContain('"customer":"Northlake Port Authority"');
  await expect(customer).toHaveValue('Northlake Port Authority');
  await expect(page.getByRole('log').getByText(/What was the amount\?/)).toBeVisible();
  await expect(form).toHaveCount(1);
  await expect(page.getByText('Transaction Saved', { exact: true })).toHaveCount(0);
});
