import { expect, test } from '@playwright/test';

test('Julie answers an open-ended trend question and opens the matching deals', async ({ page, request }) => {
  const snapshot = await (await request.get('/api/snapshot')).json();
  await page.goto('/');
  await page.getByRole('button', { name: 'Dismiss tour' }).click();
  await page.getByRole('button', { name: 'Open Julie', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill("What's going on?");
  await composer.press('Enter');

  const reply = page.locator('.agent-message').last();
  await expect(reply.locator('.reply-text').locator('p').first()).toHaveText(/Revenue (?:rose|fell|held steady at) .+\$[\d,.]+\.$/);
  await expect(reply.locator('.reply-text')).toContainText('Average deal size');
  await expect(reply.getByRole('heading', { name: 'Changes by region' })).toBeVisible();
  await expect(reply.getByRole('heading', { name: 'Periods compared' })).toBeVisible();
  await expect(reply.getByText('I’m reading this as')).toBeHidden();
  const activity = reply.locator('.decision-trace summary');
  await activity.click();
  await expect(reply.getByRole('region', { name: 'Interpreted scope' })).toContainText('Compare revenue, deal count, and average deal size');
  await activity.click();
  await expect(reply.locator('.reply-text')).toHaveAttribute('data-markdown', '');
  await expect(page).toHaveURL(/\/$/);
  const documentStarted = await page.evaluate(() => performance.timeOrigin);
  await composer.fill('Unsent follow-up');
  for (const name of ['Current period transactions', 'Comparison period transactions']) {
    const toggle = reply.getByRole('button', { name: `Preview ${name.toLowerCase()}` });
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.press('Enter');
    const preview = reply.locator('#' + await toggle.getAttribute('aria-controls'));
    const viewAll = { name: `View All ${name}`, exact: true };
    const link = preview.getByRole('link', viewAll);
    const url = new URL(await link.getAttribute('href'), page.url());
    const from = url.searchParams.get('from');
    const until = url.searchParams.get('until');
    const matching = snapshot.transactions.filter(row => row.date >= from && row.date < until);
    expect(matching.length).toBeGreaterThan(0);
    await expect(preview.getByRole('table').getByRole('row').nth(1)).toContainText(matching[0].customer);
    await expect(reply.getByRole('link', { name, exact: true })).toHaveCount(0);
    await expect(page).not.toHaveURL(url.href);
    if (name === 'Current period transactions') {
      await toggle.press('Enter');
      await toggle.hover();
      const hover = reply.locator('.reply-source-hover:popover-open');
      await expect(hover).toContainText(matching[0].customer);
      await expect(hover).not.toContainText(/Showing \d+ of/);
      await hover.getByRole('link', viewAll).click();
    } else await link.click();
    await expect(page).toHaveURL(url.href);
    await expect(page.locator('#transaction-table').getByRole('row').nth(1)).toContainText(matching[0].customer);
    await expect(composer).toHaveText('Unsent follow-up');
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStarted);
  }
});

test('Julie gives the available analysis before explaining missing data', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Dismiss tour' }).click();
  await page.getByRole('button', { name: 'Open Julie', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('How are sales doing and what is our profit margin?');
  await composer.press('Enter');

  const reply = page.locator('.agent-message').last();
  await expect(reply.locator('.reply-text').locator('p').first()).toHaveText(/Revenue (?:rose|fell|held steady at) .+\$[\d,.]+\.$/);
  await expect(reply.getByRole('button', { name: 'Preview current period transactions', exact: true })).toBeVisible();
  await expect(reply.locator('.reply-controls')).toContainText('Profit and margin require cost data.');
  await expect(page).toHaveURL(/\/$/);
});

for (const width of [1320, 390]) {
  test(`Julie reveals the beginning of a streaming reply and respects manual scrolling at ${width}px`,
    { tag: '@ui-regression' }, async ({ page }) => {
      const reducedMotion = width === 390 ? 'reduce' : 'no-preference';
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width, height: 720 });
      const id = crypto.randomUUID();
      const entries = Array.from({ length: 12 }, (_, i) => [
        { kind: 'user', message: `How did sales change for group ${i + 1}?` },
        { kind: 'note', message: 'Average deal size explains most of the change.' },
      ]).flat();
      const seeded = await page.request.post('/api/chat/history', { data: { active: id,
        threads: [{ id, title: 'Sales Performance', greeting: 'Hello', entries, draft: [], latestChoice: null, updatedAt: Date.now() }],
      } });
      expect(seeded.ok()).toBe(true);
      await page.goto('/chat');
      await page.getByRole('button', { name: 'Dismiss tour', exact: true }).click();
      await page.evaluate(() => {
        const fetch = window.fetch.bind(window);
        const encode = new TextEncoder();
        window.fetch = (url, options) => url === '/api/chat' ? Promise.resolve(new Response(new ReadableStream({
          start(controller) {
            window.sendReplyFrame = (event, data) => {
              controller.enqueue(encode.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
              if (event === 'done') controller.close();
            };
          },
        }), { headers: { 'content-type': 'text/event-stream' } })) : fetch(url, options);
      });
      const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
      const scroller = page.locator('.chat-scroll');
      const pending = page.locator('.agent-message[aria-busy=true]');
      const ask = async message => {
        await composer.fill(message);
        await composer.press('Enter');
        await expect(pending).toBeInViewport();
      };
      const sendFrame = (event, data) => page.evaluate(([type, payload]) => window.sendReplyFrame(type, payload), [event, data]);
      const finish = markdown => sendFrame('done', { kind: 'note', message: markdown, markdown });
      const top = () => scroller.evaluate(node => node.scrollTop);
      const distance = () => scroller.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop);

      await ask('Check while I read.');
      await expect.poll(distance).toBeLessThan(3);
      await scroller.evaluate(node => { node.scrollTop = 0; });
      await sendFrame('interpretation', { markdown: true });
      await finish('Julie answered while I was reading earlier messages.');
      await expect(pending).toHaveCount(0);
      await expect.poll(top).toBe(0);

      await ask('Give me the short version.');
      await expect.poll(distance).toBeLessThan(3);
      await sendFrame('interpretation', { markdown: true, trace: { durationMs: 38, route: 'Conversation follow-up' } });
      const short = 'Average deal size fell.';
      await scroller.evaluate(node => {
        window.shortReplyPositions = [node.scrollTop];
        node.addEventListener('scroll', () => window.shortReplyPositions.push(node.scrollTop));
      });
      await sendFrame('delta', { text: short });
      await expect(pending.getByText(short, { exact: true })).toBeInViewport({ ratio: 1 });
      expect(await pending.evaluate(node => node.offsetHeight < node.closest('.chat-scroll').clientHeight)).toBe(true);
      await expect.poll(distance).toBeLessThan(3);
      await sendFrame('done', { kind: 'note', message: short, markdown: short,
        trace: { durationMs: 38, route: 'Conversation follow-up' } });
      await expect(pending).toHaveCount(0);
      await expect.poll(distance).toBeLessThan(3);
      const furthest = await page.evaluate(() => Math.max(...window.shortReplyPositions));
      expect(furthest - await top()).toBeLessThanOrEqual(2);

      await ask('Give me the full analysis.');
      await expect.poll(distance).toBeLessThan(3);
      await sendFrame('interpretation', { markdown: true });
      const first = 'Revenue fell as average deal size declined.';
      await sendFrame('delta', { text: first });
      await expect(pending.getByText(first, { exact: true })).toBeInViewport({ ratio: 1 });
      const reply = page.locator('.agent-message').last();
      const detail = '\n\n' + Array.from({ length: 34 }, (_, i) => `Finding ${i + 1}. Review the underlying transactions and compare the regional mix.`).join('\n\n');
      await sendFrame('delta', { text: detail });
      const lastFinding = reply.getByText('Finding 34.', { exact: false });
      await expect(lastFinding).toBeAttached();
      await expect.poll(() => reply.evaluate(node => {
        const viewport = node.closest('.chat-scroll');
        return Math.abs(node.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 16);
      })).toBeLessThan(1);
      const anchored = await top();

      const extension = '\n\nNow compare deal size with volume.';
      await sendFrame('delta', { text: extension });
      await expect(reply.getByText(extension.trim(), { exact: true })).toBeAttached();
      await expect(lastFinding).not.toBeInViewport();
      await expect(reply.getByText(first, { exact: true })).toBeInViewport({ ratio: 1 });
      expect(Math.abs(await top() - anchored)).toBeLessThanOrEqual(1);

      await scroller.evaluate(node => { node.scrollTop += 140; });
      const userPosition = await top();
      await finish(first + detail + extension + '\n\nThe analysis is ready.');
      await expect(pending).toHaveCount(0);
      await expect(reply.getByText('The analysis is ready.', { exact: true })).not.toBeInViewport();
      expect(await top()).toBeCloseTo(userPosition, 0);
    });
}

test('Julie answers a new concentration question without changing the table', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Dismiss tour' }).click();
  await page.getByRole('button', { name: 'Open Julie', exact: true }).click();
  const tableSummary = page.locator('#table-summary');
  const before = await tableSummary.textContent();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('How much of our sales comes from the three largest customers combined?');
  await composer.press('Enter');
  const reply = page.locator('.agent-message').last();
  await expect(reply.locator('.reply-text')).toContainText(/accounted for \d+(?:\.\d+)?%/);
  await expect(reply.locator('.reply-text')).toContainText('groups deals by customer');
  await expect(reply.getByRole('button', { name: 'Preview matching transactions' })).toHaveText('Matching Transactions');
  await expect(reply.getByRole('table').first()).toBeVisible();
  await expect(reply.getByRole('table', { name: 'Preview of View matching transactions' }).getByRole('row')).toHaveCount(4);
  await expect(reply.getByRole('link', { name: 'View All matching transactions', exact: true })).toBeVisible();
  await expect(reply.getByRole('link', { name: 'View matching transactions', exact: true })).toHaveCount(0);
  await expect(tableSummary).toHaveText(before);
});

test('Sphere themes Markdown tables, quotes, and code in narrow chats', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const markdown = [
    '### Revenue detail',
    'Revenue rose. **West led the increase.**',
    '> This comparison uses the recorded sales.',
    '| Market | Current revenue in recorded currency | Previous revenue in recorded currency |',
    '| --- | ---: | ---: |',
    '| West | USD 1,000,000.00 | USD 900,000.00 |',
    ['~~~text', 'A wide line of code stays inside its own scroll area. '.repeat(5), '~~~'].join('\n'),
  ].join('\n\n').replace(/\|\n\n\|/g, '|\n|');
  await page.route('**/api/chat', route => {
    const frame = (event, body) => 'event: ' + event + '\ndata: ' + JSON.stringify(body) + '\n\n';
    return route.fulfill({
      contentType: 'text/event-stream',
      body: frame('interpretation', { markdown: true }) +
        frame('delta', { text: markdown }) +
        frame('done', { kind: 'note', message: 'Revenue rose.', markdown }),
    });
  });
  await page.goto('/chat');
  const tour = page.getByRole('button', { name: 'Dismiss tour', exact: true });
  if (await tour.isVisible()) await tour.click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('Show a revenue comparison.');
  await composer.press('Enter');

  const reply = page.locator('.reply-text[data-markdown]');
  await expect(reply.getByRole('heading', { name: 'Revenue detail', level: 3 })).toBeVisible();
  await expect(reply.locator('blockquote')).toHaveText('This comparison uses the recorded sales.');
  const tableRegion = reply.getByRole('region', { name: 'Table in reply' });
  await expect(tableRegion.getByRole('table')).toBeVisible();
  await expect(tableRegion.getByRole('cell', { name: 'West' })).toBeVisible();
  await expect(tableRegion.getByRole('cell', { name: 'USD $1,000,000.00' })).toBeVisible();
  await expect(tableRegion.getByRole('cell', { name: 'USD $900,000.00' })).toBeVisible();
  await expect(tableRegion).toHaveCSS('overflow-x', 'auto');
  await expect(reply.locator('pre')).toHaveCSS('overflow-x', 'auto');
  const bodyWidth = await reply.evaluate(element => element.clientWidth);
  for (const block of [tableRegion, reply.locator('pre')]) {
    const width = await block.evaluate(element => element.getBoundingClientRect().width);
    expect(width).toBeLessThanOrEqual(bodyWidth);
  }
});

for (const mode of ['full', 'floating', 'docked']) {
  test(`returning from transactions restores the source reply in ${mode} chat`, async ({ page }) => {
    const id = '6d8624ce-bc45-402f-893d-039c57d094fa';
    const source = 'West had recorded sales.';
    const history = await page.request.post('/api/chat/history', { data: {
      active: id,
      threads: [{ id, greeting: 'How can I help?', latestChoice: null, updatedAt: Date.now(),
        draft: ['Unsent follow-up'], entries: [
          { kind: 'note', message: source, markdown: `${source}\n\n[West transactions](/?view=transactions&region=West#transactions-heading)` },
          { kind: 'user', message: 'What about East?' },
          { kind: 'note', message: 'East also had recorded sales.' },
        ] }],
    } });
    expect(history.ok()).toBe(true);
    await page.setViewportSize(mode === 'floating' ? { width: 390, height: 780 } : { width: 1320, height: 820 });
    await page.goto(mode === 'full' ? '/chat' : '/');
    const dismiss = page.getByRole('button', { name: 'Dismiss tour' });
    if (await dismiss.isVisible()) await dismiss.click();
    if (mode !== 'full') await page.getByRole('button', { name: 'Open Julie', exact: true }).click();
    if (mode === 'docked') await page.getByRole('button', { name: 'Show chat beside dashboard' }).click();

    const origin = page.locator('.agent-message').filter({ hasText: source });
    await origin.getByRole('link', { name: 'View All West transactions', exact: true }).click();
    await expect(page).toHaveURL(/view=transactions&region=West#transactions-heading$/);
    await expect(page.locator('#active-filters')).toContainText('Region · West');
    const back = page.getByRole('button', { name: 'Back to Chat', exact: true });
    await expect(back).toBeInViewport();
    await expect(back).toHaveAttribute('data-first-use', '');
    await expect(back).not.toHaveCSS('box-shadow', 'none');
    const [arrowBounds, titleBounds] = await Promise.all([back.boundingBox(), page.locator('#transactions-heading').boundingBox()]);
    expect(arrowBounds.x).toBeGreaterThan(titleBounds.x + titleBounds.width);
    if (mode === 'full') {
      const direct = await page.context().newPage();
      await direct.goto(page.url());
      await expect(direct.locator('#active-filters')).toContainText('Region · West');
      const directBack = direct.getByRole('button', { name: 'Back to Chat', exact: true });
      await expect(directBack).toHaveCount(0);
      await direct.evaluate(threadId => history.replaceState({
        transactionSource: { conversationId: threadId, index: 99, mode: 'full' },
      }, ''), id);
      await direct.reload();
      await expect(direct.locator('#active-filters')).toContainText('Region · West');
      await expect(directBack).toHaveCount(0);
      await direct.close();

      await page.reload();
      await expect(back).toBeVisible();
      await expect(back).toHaveAttribute('data-first-use', '');
    }
    if (mode === 'floating') await page.getByRole('button', { name: 'Close chat' }).click();
    if (mode === 'docked') await page.goBack();
    else await back.click();

    const pane = { full: '#chat-page', floating: '#chat-popover', docked: '#chat-split' }[mode];
    await expect(page.locator(`${pane} #assistant`)).toBeVisible();
    await expect(origin).toBeFocused();
    await expect(origin.getByText(source, { exact: true })).toBeInViewport();
    await expect(page.getByRole('textbox', { name: 'Ask about your sales' })).toHaveText('Unsent follow-up');
    if (mode === 'full') {
      async function switchTab(name) {
        await page.locator('.topbar').hover();
        await page.getByRole('link', { name, exact: true }).click();
      }
      await expect(page).toHaveURL(/\/chat$/);
      await expect(back).toBeHidden();
      await switchTab('Overview');
      await expect(back).toBeVisible();
      await expect(back).not.toHaveAttribute('data-first-use', '');
      await expect(page.locator('#active-filters')).toContainText('Region · West');
      await back.hover();
      await expect(page.getByRole('tooltip')).toHaveText('Back to Chat');
      await expect(back.locator('[data-icon=undo]')).toBeVisible();

      await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
      await expect(back).toBeVisible();
      await back.click();
      await expect(origin).toBeFocused();
      await switchTab('Overview');
      await expect(back).toHaveCount(0);

      await switchTab('Chat');
      await origin.getByRole('link', { name: 'View All West transactions', exact: true }).click();
      await page.getByRole('button', { name: 'Remove filter Region · West' }).click();
      await expect(back).toBeVisible();
      await page.reload();
      await expect(back).toBeVisible();
      await expect(back).not.toHaveAttribute('data-first-use', '');
      await expect(page.locator('#active-filters')).toBeHidden();
      await switchTab('Chat');
      await switchTab('Overview');
      await expect(back).toHaveCount(0);
    } else if (mode === 'floating') await expect(back).toBeVisible();
  });
}

test('Saved sales tables render inline and copy with the full reply', { tag: '@ui-regression' }, async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const markdown = 'West led the increase.\n\n| Region | Revenue |\n| --- | ---: |\n| West | USD 20,000.00 |\n\n[Source transactions](/?view=transactions&region=West#transactions-heading)';
  const salesBreakdown = '### Revenue by Customer\n\n| Customer | Revenue |\n| --- | ---: |\n| Sample Client | USD 20,000.00 |';
  await page.route('**/api/chat', route => {
    const frame = (event, body) => 'event: ' + event + '\ndata: ' + JSON.stringify(body) + '\n\n';
    return route.fulfill({
      contentType: 'text/event-stream',
      body: frame('interpretation', { markdown: true }) + frame('delta', { text: markdown }) +
        frame('done', { kind: 'note', message: 'West led the increase.', markdown, salesBreakdown,
          interpretation: ['West, November 2026'],
          trace: { route: 'Sales exploration', reason: 'Computed the results.', durationMs: 140,
            approach: 'I grouped sales by customer to see who contributed to West’s revenue.',
            steps: ['Looked up sales for West.', 'Grouped revenue by customer.'] },
        }),
    });
  });
  await page.goto('/chat');
  const tour = page.getByRole('button', { name: 'Dismiss tour', exact: true });
  if (await tour.isVisible()) await tour.click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('Compare sales by region.');
  await composer.press('Enter');
  const reply = page.locator('.agent-message').last();
  await expect(reply.getByRole('heading', { name: 'Revenue by Customer' })).toBeVisible();
  await expect(reply.getByRole('cell', { name: 'Sample Client' })).toBeVisible();
  await expect(reply.getByText('Additional Breakdown')).toHaveCount(0);
  await expect(reply.getByRole('region', { name: 'Interpreted scope' })).toBeHidden();
  const summary = reply.locator('.decision-trace summary');
  await summary.click();
  await expect(reply.getByRole('region', { name: 'Interpreted scope' })).toContainText('West, November 2026');
  await expect(reply.getByText('I grouped sales by customer to see who contributed to West’s revenue.')).toBeVisible();
  await expect(reply.getByRole('list', { name: 'Activity steps' }).getByRole('listitem')).toHaveText([
    'Looked up sales for West.', 'Grouped revenue by customer.',
  ]);
  await summary.click();
  await reply.getByRole('button', { name: 'Copy message' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain(markdown + '\n\n' + salesBreakdown);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(reply.getByRole('heading', { name: 'Revenue by Customer' })).toBeVisible();
  await expect(reply.getByRole('cell', { name: 'Sample Client' })).toBeVisible();
});

test('Activity groups repeated sales scopes and omits old technical summaries', { tag: '@ui-regression' }, async ({ page }) => {
  const measures = 'Revenue by sales rep, Deal count by sales rep';
  const months = ['October 2026', 'November 2026'];
  const interpretation = [
    ...months.map(month => `${measures} (${month}, at least 20,000 USD equivalent per deal)`),
    ...months.map(month => `${measures} (${month})`),
  ];
  await page.route('**/api/chat', route => {
    const reply = {
      kind: 'note', message: 'The rankings changed.',
      interpretation,
      trace: { durationMs: 419, route: 'Sales exploration', reason: 'Ran 4 bounded read-only sales queries and 2 derived calculations.' },
    };
    return route.fulfill({ contentType: 'text/event-stream', body: `event: done\ndata: ${JSON.stringify(reply)}\n\n` });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/chat');
  const tour = page.getByRole('button', { name: 'Dismiss tour', exact: true });
  if (await tour.isVisible()) await tour.click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('Compare the rankings with and without a cutoff.');
  await composer.press('Enter');

  const reply = page.locator('.agent-message').last();
  await reply.locator('.decision-trace summary').click();
  const scope = reply.getByRole('region', { name: 'Interpreted scope' });
  await expect(scope.locator('p')).toHaveCount(1);
  await expect(scope.locator('p')).toHaveText('Revenue and deal count by sales rep for October and November 2026, with and without a $20,000 USD-equivalent minimum per deal.');
  await expect(scope.locator('p')).toBeVisible();
  await expect(reply.getByRole('list', { name: 'Activity steps' })).toBeHidden();
  await expect(reply.getByText('bounded read-only sales queries', { exact: false })).toHaveCount(0);

  await page.reload();
  await reply.locator('.decision-trace summary').click();
  await expect(scope.locator('p')).toHaveCount(1);
  await expect(reply.getByRole('list', { name: 'Activity steps' })).toBeHidden();
});

test('Julie renders Markdown in new and saved follow-up replies', { tag: '@ui-regression' }, async ({ page }) => {
  const id = crypto.randomUUID();
  const thread = { id, title: 'Unusual deals', greeting: 'Hello', updatedAt: Date.now(), draft: [], latestChoice: null,
    entries: [{ kind: 'user', message: 'What was the threshold for an unusually large deal?' },
      { kind: 'note', message: 'The earlier result used **USD 24,000.00** as its cutoff.',
        trace: { route: 'Conversation follow-up', reason: 'Explained the recorded cutoff.' } }] };
  const seeded = await page.request.post('/api/chat/history', { data: { active: id, threads: [thread] } });
  expect(seeded.ok()).toBe(true);
  await page.goto('/chat');
  await page.getByRole('button', { name: 'Dismiss tour', exact: true }).click();
  const amounts = page.locator('.reply-text strong').filter({ hasText: 'USD $24,000.00' });
  await expect(amounts).toHaveCount(1);
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('Could you explain the cutoff in more detail?');
  await composer.press('Enter');
  await expect(amounts).toHaveCount(2);
  await expect(page.locator('.agent-message[aria-busy=true]')).toHaveCount(0);
  await expect(page.getByRole('log')).not.toContainText('**');
  await page.reload();
  await expect(amounts).toHaveCount(2);
});

test('Activity has an expand control only when there is something to show', { tag: '@ui-regression' }, async ({ page }) => {
  await page.route('**/api/chat', route => {
    const response = { kind: 'note', message: 'You’re welcome.',
      trace: { durationMs: 29, route: 'Conversation', reason: 'Answered directly in chat.' } };
    return route.fulfill({ contentType: 'text/event-stream',
      body: `event: done\ndata: ${JSON.stringify(response)}\n\n` });
  });
  await page.goto('/chat');
  const tour = page.getByRole('button', { name: 'Dismiss tour', exact: true });
  if (await tour.isVisible()) await tour.click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('Thanks!');
  await composer.press('Enter');
  const reply = page.locator('.agent-message').last();
  await expect(reply.getByText('Thought for 29 ms')).toBeVisible();
  await expect(reply.locator('.decision-trace')).toBeHidden();
  await expect(reply.locator('.trace-chevron')).toBeHidden();
  await expect(reply.getByText('Answered directly in chat.')).toHaveCount(0);
});

for (const reducedMotion of ['no-preference', 'reduce']) {
  test(`Chat entrance respects the ${reducedMotion} motion preference`, { tag: '@ui-regression' }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      window.chatEntrances = [];
      Element.prototype.animate = function (frames, options) {
        if (this.id === 'chat-page' || this.id === 'assistant') {
          window.chatEntrances.push({ id: this.id, opacity: frames.map(frame => frame.opacity) });
        }
        return animate.call(this, frames, options);
      };
    });
    await page.goto('/chat');
    await expect(page.locator('#chat-page')).toBeVisible();
    const tour = page.getByRole('button', { name: 'Dismiss tour', exact: true });
    if (await tour.isVisible()) await tour.click();
    const entries = () => page.evaluate(() => window.chatEntrances);
    const full = { id: 'chat-page', opacity: [0, 1] };
    const floating = { id: 'assistant', opacity: [0, 1] };
    await expect.poll(entries).toEqual(reducedMotion === 'reduce' ? [] : [full]);
    await page.getByRole('link', { name: 'Sphere overview', exact: true }).click();
    await page.getByRole('button', { name: 'Open Julie', exact: true }).click();
    await expect(page.locator('#chat-popover')).toBeVisible();
    await expect.poll(entries).toEqual(reducedMotion === 'reduce' ? [] : [full, floating]);
  });
}
