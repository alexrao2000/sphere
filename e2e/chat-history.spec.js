import { expect, test } from '@playwright/test';

test('Julie migrates existing chats and restores new messages and drafts from SQLite', async ({ page, context }) => {
  const id = 'a5464dbe-7de8-46e6-b96d-94159affd6b6';
  await page.addInitScript(threadId => {
    if (sessionStorage.getItem('test.history.seeded')) return;
    sessionStorage.setItem('test.history.seeded', '1');
    sessionStorage.setItem('salesroom.activeChat', JSON.stringify(threadId));
    localStorage.setItem('salesroom.conversations', JSON.stringify({
      [threadId]: {
        id: threadId,
        greeting: 'How can I help?',
        entries: [{ kind: 'note', message: 'This reply is from before the upgrade.' }],
        latestChoice: null,
        updatedAt: Date.now(),
        draft: ['What’s our total revenue?'],
      },
    }));
  }, id);

  const historyUrl = '**/api/chat/history';
  const openJulie = () => page.getByRole('button', { name: 'Open Julie' }).click();
  await page.route(historyUrl, route => route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Dismiss tour' }).click();
  await openJulie();
  await expect(page.locator('#chat-history-error')).toContainText('couldn’t load saved chats');
  expect(await page.evaluate(() => localStorage.getItem('salesroom.conversations'))).toContain(id);

  await page.unroute(historyUrl);
  await page.reload();
  await openJulie();
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  await expect(page.getByText('This reply is from before the upgrade.')).toBeVisible();
  await expect(input).toHaveText('What’s our total revenue?');
  const chatCookies = (await context.cookies()).filter(cookie => cookie.name.startsWith('sphere_chat'));
  expect(chatCookies).toHaveLength(1);
  expect(chatCookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Strict' });

  await input.fill('What is our total revenue?');
  await input.press('Enter');
  await expect(page.locator('.reply-report')).toContainText('Total revenue');
  await expect(page.locator('.reply-observation')).toContainText(/Among these deals/);
  await input.fill('Break those down by region');
  const check = () => page.request.get('/api/chat/history').then(response => response.json());
  await expect.poll(async () => (await check()).threads.find(thread => thread.id === id)?.draft)
    .toEqual(['Break those down by region']);
  expect(await page.evaluate(() => [
    localStorage.getItem('salesroom.conversations'), localStorage.getItem('salesroom.scope'),
    sessionStorage.getItem('salesroom.activeChat'),
  ])).toEqual([null, null, null]);

  await page.reload();
  await openJulie();
  await expect(page.getByText('This reply is from before the upgrade.')).toBeVisible();
  await expect(page.locator('.reply-report')).toContainText('Total revenue');
  await expect(page.locator('.reply-observation')).toContainText(/Among these deals/);
  await expect(input).toHaveText('Break those down by region');
});

test('Julie reopens a saved reply with an inline transaction preview', async ({ page }) => {
  const id = '79c9a629-4cf5-4e0d-9e68-78adf165e8d2';
  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  const first = snapshot.transactions.find(row => row.region === 'West');
  const markdown = `West had recorded sales.\n\n[View West transactions](/?view=transactions&region=West#transactions-heading)\n\n[Open one transaction](/?view=transactions&transactionId=${first.id}#transactions-heading)`;
  const history = await page.request.post('/api/chat/history', { data: {
    active: id,
    threads: [{ id, greeting: 'How can I help?', draft: ['Break that down by rep'],
      latestChoice: null, updatedAt: Date.now(), entries: [{ kind: 'note', message: 'West had recorded sales.', markdown }] }],
  } });
  expect(history.ok()).toBe(true);

  await page.goto('/chat');
  await expect(page.getByRole('textbox', { name: 'Ask about your sales' })).toHaveText('Break that down by rep');
  const preview = page.getByRole('table', { name: 'Preview of View West transactions' });
  await expect(preview.getByRole('row').nth(1)).toContainText(first.customer);
  await expect(page.getByRole('link', { name: 'View West transactions', exact: true })).toHaveCount(0);
  const deal = page.getByRole('link', { name: 'Open one transaction' });
  await expect(deal).toBeVisible();
  expect(first.id).toMatch(/^[0-9a-f]{32}$/);
  await deal.click();
  await expect(page).toHaveURL(new RegExp(`transactionId=${first.id}#transactions-heading$`));
  const rows = page.locator('#transaction-table tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(first.customer);
  const back = page.getByRole('button', { name: 'Back to Chat' });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.locator('.agent-message').filter({ has: deal })).toBeFocused();

  await expect(page.locator('.reply-source-preview:not([popover])')).not.toContainText(/Showing \d+ of/);
  await page.getByRole('link', { name: 'View All West transactions' }).click();
  await expect(page).toHaveURL(/view=transactions&region=West#transactions-heading$/);
  await expect(page.locator('#transaction-table').getByRole('row').nth(1)).toContainText(first.customer);
});

for (const width of [1280, 390]) {
  test(`History pins its heading and fades only the edges with more conversations at ${width}px`,
    { tag: '@ui-regression' }, async ({ page }) => {
      const threads = Array.from({ length: 40 }, (_, index) => ({
        id: crypto.randomUUID(), greeting: 'Hello', updatedAt: Date.now() - index, draft: [], latestChoice: null,
        entries: [{ kind: 'user', message: `Question ${index + 1}` }],
      }));
      const seeded = await page.request.post('/api/chat/history', { data: { active: threads[0].id, threads } });
      expect(seeded.ok()).toBe(true);
      await page.setViewportSize({ width, height: 600 });
      await page.goto('/chat');
      const history = page.getByRole('complementary', { name: 'Conversation history' });
      await page.getByRole('button', { name: 'Dismiss tour', exact: true }).click();
      if (width < 900) await page.getByRole('button', { name: 'Conversation history', exact: true }).click();
      await expect(history.getByRole('button', { name: 'Question 1', exact: true })).toBeVisible();

      const heading = history.getByRole('heading', { name: 'History', exact: true });
      const scroll = history.locator('.chat-history-scroll');
      const hidden = 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)';
      const expectFades = async (top, bottom) => {
        await expect(scroll).toHaveCSS('--history-fade-top', top ? '24px' : '');
        await expect(scroll).toHaveCSS('--history-fade-bottom', bottom ? '24px' : '');
        await expect(scroll).toHaveCSS('mask-image', top || bottom ? /linear-gradient/ : 'none');
      };
      await expect(heading).toBeInViewport({ ratio: 1 });
      const headingBounds = await heading.boundingBox();
      await expectFades(false, true);
      await expect(history).toHaveCSS('mask-image', 'none');
      await expect(scroll).toHaveCSS('scrollbar-color', hidden);

      const size = await scroll.evaluate(node => node.clientWidth);
      await scroll.hover();
      await page.mouse.wheel(0, 180);
      await expect(scroll).toHaveAttribute('data-scrolling', '');
      expect(await scroll.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
      await expectFades(true, true);
      expect(await heading.boundingBox()).toEqual(headingBounds);
      await expect(scroll).toHaveCSS('scrollbar-width', 'thin');
      await expect(scroll).not.toHaveCSS('scrollbar-color', hidden);
      await expect(scroll).not.toHaveAttribute('data-scrolling', '');
      await expect(scroll).toHaveCSS('scrollbar-color', hidden);
      expect(await scroll.evaluate(node => node.clientWidth)).toBe(size);

      await scroll.evaluate(node => { node.scrollTop = node.scrollHeight; });
      await expectFades(true, false);
      expect(await heading.boundingBox()).toEqual(headingBounds);
      await expect(history.getByRole('button', { name: 'Question 40', exact: true })).toBeInViewport();
      await scroll.evaluate(node => { node.scrollTop = 0; });
      await expectFades(false, true);

      if (width >= 900) {
        await page.setViewportSize({ width, height: 1800 });
        await expectFades(false, false);
      }
    });
}

for (const width of [1320, 390]) {
  test(`the transcript fades a clipped message at the top at ${width}px`, { tag: '@ui-regression' }, async ({ page }) => {
    await page.setViewportSize({ width, height: 750 });
    const id = '6ed868dc-1252-47d3-997e-6aab660aeebd';
    const entries = Array.from({ length: 16 }, (_, index) => [
      { kind: 'user', message: `Question ${index + 1} about this month's sales` },
      { kind: 'note', message: 'The answer appears below the question in the transcript.' },
    ]).flat();
    const history = await page.request.post('/api/chat/history', { data: {
      active: id, threads: [{ id, title: 'Monthly sales', greeting: 'Hello', draft: [], latestChoice: null,
        updatedAt: Date.now(), entries }],
    } });
    expect(history.ok()).toBe(true);

    await page.goto('/chat');
    await page.getByRole('button', { name: 'Dismiss tour' }).click();
    const scroll = page.locator('#chat-scroll');
    const first = scroll.locator('.user-message > p').first();
    await expect(first).toHaveText(entries[0].message);
    await scroll.evaluate(node => {
      const viewport = node.getBoundingClientRect();
      const message = node.querySelector('.user-message > p').getBoundingClientRect();
      node.scrollTop += message.top - viewport.top + message.height / 2;
    });
    await expect(scroll).toHaveAttribute('data-clipped-top', '');
    await expect(scroll).toHaveCSS('mask-image', /linear-gradient/);
    const [viewport, message] = await Promise.all([scroll.boundingBox(), first.boundingBox()]);
    expect(message.y).toBeLessThan(viewport.y);
    expect(message.y + message.height).toBeGreaterThan(viewport.y);

    await scroll.evaluate(node => { node.scrollTop = 0; });
    await expect(scroll).toHaveCSS('mask-image', 'none');
    await expect(first).toBeInViewport({ ratio: 1 });
  });
}
