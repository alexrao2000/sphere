import { expect, test } from '@playwright/test';

const button = (page, name) => page.getByRole('button', { name, exact: true });

async function openDashboard(page) {
  await page.goto('/');
  await button(page, 'Dismiss tour').click();
  await expect(page.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible();
  await expect(page.getByRole('row').nth(1)).toBeVisible();
}

async function openJulie(page) {
  await openDashboard(page);
  await button(page, 'Open Julie').click();
  return page.getByRole('textbox', { name: 'Ask about your sales' });
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

test('navigation keeps the tab geometry when the star moves', async ({ page }) => {
  await openDashboard(page);
  const header = page.locator('.topbar');
  await header.hover();
  const tabs = header.getByRole('link', { name: /^(Overview|Chat)$/ });
  const measure = () => tabs.evaluateAll(links => links.map(link => {
    const star = getComputedStyle(link, '::after');
    return { width: link.offsetWidth, star: star.content !== 'none', position: star.position };
  }));
  const before = await measure();
  expect(before.map(tab => tab.star)).toEqual([true, false]);
  expect(before[0].position).toBe('absolute');
  await header.getByRole('link', { name: 'Chat', exact: true }).click();
  const after = await measure();
  expect(after.map(tab => tab.star)).toEqual([false, true]);
  expect(after.map(tab => tab.width)).toEqual(before.map(tab => tab.width));
  await header.getByRole('link', { name: 'Overview', exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await header.boundingBox()).y).toBeLessThan(0);
});

test('the tab indicator slides and the star animates only with motion enabled', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDashboard(page);
  const header = page.locator('.topbar');
  await header.hover();
  const tabs = page.locator('.top-tabs');
  const chat = header.getByRole('link', { name: 'Chat', exact: true });
  await chat.click();
  const motion = await chat.evaluate(link => ({
    star: getComputedStyle(link, '::after').animationName,
    indicator: getComputedStyle(link.parentElement, '::before').transitionProperty,
    slide: document.getElementById('chat-page').getAnimations().length,
  }));
  expect(motion).toEqual({ star: 'tab-star-arrive', indicator: 'left, width', slide: 1 });
  await expect.poll(() => tabs.evaluate(nav => getComputedStyle(nav, '::before').left)).toBe(
    await chat.evaluate(link => `${link.offsetLeft}px`),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overview = header.getByRole('link', { name: 'Overview', exact: true });
  await overview.click();
  expect(await overview.evaluate(link => getComputedStyle(link, '::after').animationName)).toBe('none');
});

test('header tabs are transparent outside hover and keyboard focus, even after a page drag', async ({ page }) => {
  await openDashboard(page);
  const tabs = page.locator('.top-tabs');
  const tabsAreExposed = () => page.locator('.top-tabs-slot').evaluate(slot =>
    slot.firstElementChild.getBoundingClientRect().bottom > slot.getBoundingClientRect().top);
  const backgroundEffects = button(page, 'Background effects');
  await backgroundEffects.click();
  await expect.poll(tabsAreExposed).toBe(true);
  await expect(tabs).toHaveCSS('opacity', '1');
  await drag(page, { x: 850, y: 92 }, { x: 850, y: 180 });
  await expect.poll(tabsAreExposed).toBe(false);
  await expect(tabs).toHaveCSS('opacity', '0');
  await expect(tabs).toHaveCSS('pointer-events', 'none');
  await backgroundEffects.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('link', { name: 'Chat', exact: true })).toBeFocused();
  await expect.poll(tabsAreExposed).toBe(true);
  await expect(tabs).toHaveCSS('opacity', '1');
});

test('dropdowns align to the trigger and search by typing', async ({ page }) => {
  await openDashboard(page);
  const trigger = button(page, 'Country: All countries');
  await trigger.click();
  const search = page.getByRole('combobox', { name: 'Search Country' });
  await search.fill('cote ivoire');
  await expect(page.getByRole('option', { name: /Côte d’Ivoire|Côte d'Ivoire|Ivory Coast/ })).toBeVisible();
  const [control, menu] = await Promise.all([trigger.boundingBox(), page.locator('#sphere-select-menu').boundingBox()]);
  expect(Math.abs(menu.x - control.x)).toBeLessThan(1);
  expect(Math.abs(menu.width - control.width)).toBeLessThan(1);
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page.getByRole('button', { name: /^Country: (?!All countries)/ })).toBeVisible();
});

test('scatter defaults to company dates, with an optional transaction count axis', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  const plot = page.getByRole('group', { name: 'Activity chart' });
  await button(page, 'Scatter').click();
  await button(page, 'Date range: Last 12 weeks').click();
  await page.getByRole('option', { name: 'All time', exact: true }).click();
  await expect(plot.locator('.scatter-point')).toHaveCount(new Set(snapshot.transactions.map(row => `${row.date.slice(0, 10)}:${row.customer}`)).size);
  await expect(plot.locator('.scatter-x-title')).toHaveText('Date (UTC)');
  await expect(plot.locator('.scatter-x-ticks span').last()).toHaveCSS('white-space', 'nowrap');
  await expect(plot.locator('.scatter-y-title')).toHaveText('Revenue (USD)');

  await button(page, 'Client: Find a client').click();
  await page.getByRole('combobox', { name: 'Search Client' }).fill('beacon west');
  await page.getByRole('option', { name: 'Beacon West', exact: true }).click();
  const companyDots = plot.getByRole('button', { name: /^Beacon West,/ });
  const deals = snapshot.transactions.filter(row => row.customer === 'Beacon West');
  const dates = [...new Set(deals.map(deal => deal.date.slice(0, 10)))].sort();
  await expect(plot.locator('.scatter-point[data-client-match]')).toHaveCount(dates.length);
  expect((await companyDots.first().boundingBox()).x).toBeLessThan((await companyDots.last().boundingBox()).x);
  await expect(page.locator('#chart-readout')).toContainText(`${deals.length} transactions`);
  const readout = await page.locator('#chart-readout').boundingBox();
  const drillDown = await button(page, 'Show transactions').boundingBox();
  expect(drillDown.y).toBeGreaterThanOrEqual(readout.y + readout.height);

  const axis = page.getByRole('group', { name: 'X axis' });
  await axis.getByRole('button', { name: 'Transactions', exact: true }).click();
  await expect(plot.locator('.scatter-x-title')).toHaveText('Transactions');
  await expect(companyDots).toHaveCount(1);
  await expect(companyDots).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Show transactions').click();
  await expect(page.locator('#active-filters')).toContainText('Customer · Beacon West');
  await expect(page.locator('#table-summary')).toHaveText(`${deals.length} matching transactions`);

  await button(page, 'Metric: Revenue').click();
  await page.getByRole('option', { name: 'Transactions', exact: true }).click();
  await expect(plot.locator('.scatter-x-title')).toHaveText('Date (UTC)');
  await expect(plot.locator('.scatter-y-title')).toHaveText('Transactions');
  await expect(axis.getByRole('button', { name: 'Transactions', exact: true })).toBeDisabled();
  await companyDots.first().press('Enter');
  await expect(companyDots.first()).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Show transactions').click();
  const thatDay = deals.filter(deal => deal.date.startsWith(dates[0])).length;
  await expect(page.locator('#table-summary')).toHaveText(`${thatDay} matching transactions`);

  await button(page, 'Bar').click();
  await expect(button(page, 'Group by: Week')).toBeVisible();
  await button(page, 'Group by: Week').click();
  await page.getByRole('option', { name: 'Client', exact: true }).click();
  await expect(plot.locator('.bar-point')).toHaveCount(new Set(snapshot.transactions.map(row => row.customer)).size);
  await expect(plot.getByText('Beacon West', { exact: true })).toHaveAttribute('title', 'Beacon West');
});

test('pie slices can open client transactions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  const plot = page.getByRole('group', { name: 'Activity chart' });
  await button(page, 'Pie').click();
  await expect(plot.locator('.pie-slices')).toBeVisible();
  await button(page, 'Group by: Region').click();
  await page.getByRole('option', { name: 'Client', exact: true }).click();
  const client = plot.locator('button.pie-key').first();
  const label = await client.locator('span').first().textContent();
  await client.click();
  await expect(page.locator('#chart-readout')).toContainText(label);
  await button(page, 'Show transactions').click();
  await expect(page.locator('#active-filters')).toContainText(label);
  await expect(page.getByRole('columnheader', { name: 'Client Name' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Sales Rep' })).toBeVisible();

  await button(page, 'Bar').click();
  await expect(button(page, 'Group by: Week')).toBeVisible();
});

test('continent icons fit the phone-width toolbar and disclose their full names', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  const rail = page.getByRole('group', { name: 'Browse continents' });
  const africa = rail.getByRole('button', { name: 'Africa', exact: true });
  await expect(rail.getByRole('button')).toHaveCount(8);
  const geometry = await rail.evaluate(node => ({
    overflow: node.scrollWidth > node.clientWidth,
    rows: new Set([...node.children].map(button => button.offsetTop)).size,
  }));
  expect(geometry).toEqual({ overflow: false, rows: 1 });
  const [continent, simulation] = await Promise.all([africa.boundingBox(), button(page, 'Simulate sales').boundingBox()]);
  expect(Math.abs(continent.y + continent.height / 2 - simulation.y - simulation.height / 2)).toBeLessThan(1);
  await africa.hover();
  const tip = page.getByRole('tooltip');
  await expect(tip).toHaveText('Africa');
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
});

test('globe drag hides the hint and preserves country until the continent changes', async ({ page }) => {
  await openDashboard(page);
  await button(page, 'Country: All countries').click();
  const search = page.getByRole('combobox', { name: 'Search Country' });
  await search.fill('Canada');
  await page.getByRole('option', { name: 'Canada', exact: true }).click();
  const globe = page.locator('#globe');
  await globe.scrollIntoViewIfNeeded();
  const bounds = await globe.boundingBox();
  const from = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  await drag(page, from, { x: from.x + 70, y: from.y + 24 });
  await expect(page.locator('.globe-tools')).toHaveAttribute('data-dismissed', '');
  await expect(button(page, 'Country: Canada')).toBeVisible();
  await page.getByRole('group', { name: 'Browse continents' }).getByRole('button', { name: 'Europe', exact: true }).click();
  await expect(button(page, 'Country: All countries')).toBeVisible();
  await expect(button(page, 'Region: Europe')).toBeVisible();
  await expect(page.locator('#active-filters')).toContainText('Continent · Europe');
  await page.reload();
  await expect(page.locator('.globe-tools')).not.toHaveAttribute('data-dismissed', '');
});

test('the U.S. globe pin reveals territory filters scoped to United States transactions', async ({ page }) => {
  await openDashboard(page);
  const pin = button(page, 'Filter United States');
  await pin.click();
  const west = button(page, 'Filter U.S. West');
  await expect(west).toBeVisible();
  await expect(button(page, 'Filter U.S. Central')).toBeVisible();
  await expect(button(page, 'Filter U.S. East')).toBeVisible();
  await pin.press('Tab');
  await expect(west).toBeFocused();
  await west.click();
  await expect(west).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Region: U.S. West')).toBeVisible();
  await expect(page.locator('#active-filters')).toContainText('Country · United States');
  await expect(page.locator('#transaction-rows tr').first()).toContainText('West United States');

  const territories = page.getByRole('group', { name: 'U.S. sales territories' });
  const alignedWithPin = async () => {
    const [anchor, group] = await Promise.all([pin.boundingBox(), territories.boundingBox()]);
    return Math.abs(anchor.x + anchor.width / 2 - group.x - group.width / 2) < 1 && group.y > anchor.y + anchor.height;
  };
  await expect.poll(alignedWithPin).toBe(true);
  const before = await territories.boundingBox();
  const rotation = page.locator('#globe');
  await rotation.press('ArrowRight');
  await expect.poll(async () => Math.abs((await territories.boundingBox()).x - before.x)).toBeGreaterThan(20);
  await expect.poll(alignedWithPin).toBe(true);
  for (let step = 0; step < 6; step += 1) await rotation.press('ArrowRight');
  await expect(territories).toBeHidden();
  await expect(page.locator('#active-filters')).toContainText('Region · West');
  for (let step = 0; step < 7; step += 1) await rotation.press('ArrowLeft');
  await expect(territories).toBeVisible();
  await expect(west).toHaveAttribute('aria-pressed', 'true');
  await west.click();
  await expect(west).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#active-filters')).not.toContainText('Region · West');
});

test('clicking a selected country pin again clears the country filter', async ({ page }) => {
  await openDashboard(page);
  const pin = button(page, 'Filter Canada');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Country: Canada')).toBeVisible();
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, 'Country: All countries')).toBeVisible();
});

test('U.S. territory controls stay reachable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  await button(page, 'Filter United States').click();
  await button(page, 'Filter U.S. Central').click();
  await expect(page.locator('#active-filters')).toContainText('Region · Central');
});

test('Julie opens with a compact aligned composer and remembers conversations', async ({ page }) => {
  const input = await openJulie(page);
  const panel = page.locator('#assistant');
  await expect(panel.locator('form.transaction-form')).toHaveCount(0);
  await expect(button(page, 'Send message')).toHaveCSS('border-top-left-radius', '50%');
  const suggestions = await panel.locator('.suggestion').evaluateAll(rows => rows.map(row => {
    const bounds = row.getBoundingClientRect();
    return { x: bounds.x, y: bounds.y, font: getComputedStyle(row).fontSize };
  }));
  expect(suggestions.map(row => row.x)).toEqual(Array(4).fill(suggestions[0].x));
  expect(suggestions[0].y).toBeLessThan(suggestions[1].y);
  expect(suggestions[1].y).toBeLessThan(suggestions[2].y);
  expect(suggestions[0].font).toBe('14px');
  await expect(panel.locator('.suggestion').first()).toHaveText('I’d like to log a new transaction.');
  await expect(panel.locator('.suggestion').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(panel.locator('#chat-greeting')).toHaveCSS('text-align', 'center');
  await input.focus();
  expect(await input.evaluate(field => {
    const placeholder = getComputedStyle(field, '::before');
    const selection = window.getSelection();
    return [placeholder.position, Number(placeholder.opacity), selection.anchorNode === field && selection.anchorOffset === 0];
  })).toEqual(['absolute', 0.68, true]);
  await input.fill('Hi');
  await input.press('Enter');
  const greeting = panel.getByRole('log').getByText('Hey! What can I help you with?', { exact: true });
  await expect(greeting).toBeVisible();
  await expect(panel.locator('.reply-head')).toBeHidden();
  const [composer, reply] = await Promise.all([panel.locator('.composer').boundingBox(), panel.locator('.reply-text').boundingBox()]);
  expect(Math.abs(composer.x - reply.x)).toBeLessThan(1);
  await button(page, 'New chat').click();
  await expect(panel.locator('#chat-greeting')).toBeVisible();
  await button(page, 'Conversation history').click();
  await button(page, 'Greeting with Julie').click();
  await expect(greeting).toBeVisible();
  await input.fill('What is our total revenue?');
  await input.press('Enter');
  await expect(page.locator('.reply-report')).toContainText('Total revenue');
  await button(page, 'Conversation history').click();
  await expect(button(page, 'Total revenue')).toBeVisible();
});

test('Julie shows revenue and recent deals together at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const input = await openJulie(page);
  await input.fill('Can you list me some revenue and deals?');
  await input.press('Enter');
  const response = page.locator('.agent-message');
  await expect(response.locator('.reply-report')).toContainText('Total revenue');
  await expect(response.getByText(/matching deals/)).toHaveCount(1);
  const rows = response.getByRole('list', { name: 'Most recent deals' }).getByRole('listitem');
  await expect(rows).toHaveCount(5);
  expect(await rows.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth))).toBe(true);
  await expect(response.getByText('Showing all transactions.')).toHaveCount(0);
  const trace = response.locator('.decision-trace');
  await expect(trace).not.toHaveAttribute('open', '');
  expect((await trace.boundingBox()).y).toBeLessThan((await response.locator('.reply-text').boundingBox()).y);
  const timing = trace.locator('summary');
  await expect(timing).toHaveText(/^Thought for (?:<1|\d+(?:\.\d+)?) (?:ms|s)$/);
  await timing.click();
  await expect(trace).toContainText('across all dates and regions');
  await expect(trace).toContainText('Selected the 5 most recent by transaction date');
  await button(page, 'New chat').click();
  await input.fill('Total revenue and deal count in India');
  await input.press('Enter');
  await expect(response.locator('.reply-report')).toHaveText([/^Total revenue/, /matching transactions$/]);
  await expect(response.locator('.reply-interpretation')).toHaveText('Country · India');
  await button(page, 'New chat').click();
  await input.fill('Who is our sales rep in India?');
  await input.press('Enter');
  await expect(response.locator('.reply-report')).toContainText('Ananya Mehta');
});

test('Julie renders attachment chips and inserts the transaction form on demand', async ({ page }) => {
  const input = await openJulie(page);
  const panel = page.locator('#assistant');
  const file = {
    name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from('Customer,Revenue\nAtlas,2500'),
  };
  const picker = panel.locator('input[type=file]');
  await input.fill('Explain the revenue.');
  await input.press('Home');
  await input.press('ArrowRight');
  await picker.setInputFiles(file);
  await expect(button(page, 'Remove example.csv')).toBeVisible();
  expect(await input.locator('.component-chip').evaluate(node => [
    node.previousSibling.textContent, node.nextSibling.textContent,
  ])).toEqual(['E', 'xplain the revenue.']);
  await button(page, 'Remove example.csv').click();
  await expect(input).toHaveText('Explain the revenue.');
  await input.fill('');
  await picker.setInputFiles(file);
  await expect(button(page, 'Remove example.csv')).toBeVisible();
  await button(page, 'Send message').click();
  await expect(panel.locator('pre')).toContainText('Atlas,2500');
  await expect(panel.locator('.user-message .component-chip')).toHaveText('example.csv');
  const chatCalls = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/chat') chatCalls.push(request);
  });
  await button(page, 'New chat').click();
  await panel.getByRole('button', { name: 'I’d like to log a new transaction.', exact: true }).click();
  const turn = panel.getByRole('article', { name: 'Transaction form from Julie' });
  const form = turn.getByRole('form', { name: 'New transaction' });
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toBeFocused();
  await expect(turn.getByRole('button', { name: 'Copy message' })).toHaveCount(0);
  expect(chatCalls).toHaveLength(0);
  await form.getByRole('button', { name: 'Cancel' }).click();
  const result = turn.locator('.transaction-result');
  const [mark, title] = await Promise.all([
    result.locator('.transaction-result-icon').boundingBox(), result.getByText('Form closed').boundingBox(),
  ]);
  expect(Math.abs(mark.y + mark.height / 2 - title.y - title.height / 2)).toBeLessThan(1);
  await expect(page).toHaveURL(/\/$/);
});

test('inline transaction links keep their own filters after later replies and in a new tab', async ({ page, context }) => {
  const input = await openJulie(page);
  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  const india = snapshot.transactions.filter(row => row.country === 'India');
  const transactionList = () => page.locator('.reply-text').getByRole('link', { name: 'View transactions', exact: true });
  const heading = page.getByRole('heading', { name: 'Transactions', exact: true });
  const popover = page.locator('#chat-popover');

  await input.fill('Show me all deals in India');
  await input.press('Enter');
  await expect(transactionList()).toHaveCount(1);
  await input.fill('List every single deal');
  await input.press('Enter');
  await expect(transactionList()).toHaveCount(2);
  const indiaLink = await transactionList().first().getAttribute('href');
  expect(indiaLink).toContain('country=India');
  await expect(page.locator('.chat-footer').getByText('View transactions')).toHaveCount(0);
  await expect(page.locator('.agent-message').last()).toContainText(`${snapshot.transactions.length} matching deals`);
  await transactionList().last().click();
  await expect(popover).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.locator('#table-summary')).toContainText(`${snapshot.transactions.length} transactions`);
  await expect(page.locator('#transactions [data-filter-keys]')).toHaveCount(0);

  await transactionList().first().click();
  await expect(popover).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.locator('#table-summary')).toHaveText(`${india.length} matching transactions`);
  await expect(page.locator('#active-filters')).toContainText('Country · India');
  await button(page, 'Next page').click();
  await expect(page.locator('#page-count')).toContainText(`8–${Math.min(14, india.length)} of ${india.length}`);

  const linked = await context.newPage();
  await linked.goto(indiaLink);
  await expect(linked.locator('#active-filters')).toContainText('Country · India');
  await expect(linked.locator('#table-summary')).toHaveText(`${india.length} matching transactions`);
  await linked.close();
});

test('popover filters announce who changed the table and bring it into view', async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 680 });
  const input = await openJulie(page);
  const heading = page.getByRole('heading', { name: 'Transactions', exact: true });
  await expect(heading).not.toBeInViewport();
  await input.fill('Show me deals in India');
  await input.press('Enter');
  await expect(page.locator('#table-summary')).toContainText('Filtered by Julie');
  await expect(page.locator('#active-filters')).toContainText('Country · India');
  await expect(heading).toBeInViewport();
  await expect(page.locator('#chat-popover')).toBeVisible();
  await expect(input).toBeFocused();
});

test('a narrated sale saves only after review and reaches another tab live', async ({ page }) => {
  const input = await openJulie(page);
  const dashboard = await page.context().newPage();
  await dashboard.goto('/');
  await expect(dashboard.locator('#transaction-rows tr').first()).toBeVisible();
  const before = await dashboard.request.get('/api/snapshot').then(response => response.json());

  await input.fill('Riley Tan just struck a deal with us on the east coast. Could you add that in?');
  await input.press('Enter');
  const form = page.getByRole('form', { name: 'New transaction' });
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toHaveValue('Riley Tan');
  await expect(form.locator('select[name=region]')).toHaveValue('East');
  await expect(form.locator('select[name=currency]')).toHaveValue('');
  await expect(form.locator('select[name=rep]')).toHaveValue('');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('');
  await form.getByRole('button', { name: 'Cancel' }).click();

  await input.fill('Record a $12,500 USD deal with Ember Works in East, closed by John Doe.');
  await input.press('Enter');
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toHaveValue('Ember Works');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('12500.00');
  await expect(form.locator('select[name=rep]')).toHaveValue('John Doe');
  await expect(form.locator('select[name=currency]')).toHaveValue('USD');
  await expect(dashboard.getByText('Ember Works', { exact: true })).toHaveCount(0);
  const pending = await dashboard.request.get('/api/snapshot').then(response => response.json());
  expect(pending.analytics.count).toBe(before.analytics.count);
  await form.getByRole('button', { name: 'Save transaction' }).click();
  await expect(page.getByText('Transaction saved', { exact: true })).toBeVisible();
  await expect(dashboard.locator('#transaction-rows tr').first()).toContainText('Ember Works');
  await expect(dashboard.locator('#transaction-rows tr').first()).toContainText('$12,500.00');
  const after = await dashboard.request.get('/api/snapshot').then(response => response.json());
  expect(after.analytics.count).toBe(before.analytics.count + 1);
});

test('split chat fits alongside Activity and retains the same draft in full chat', async ({ page }) => {
  const input = await openJulie(page);
  await input.fill('Show West deals');
  await button(page, 'Show chat beside dashboard').click();
  const split = page.locator('#chat-split');
  await expect(split).toBeVisible();
  const [chart, chat, table] = await Promise.all([
    page.getByRole('region', { name: 'Activity' }).boundingBox(), split.boundingBox(),
    page.locator('#transactions').boundingBox(),
  ]);
  expect(chart.x + chart.width).toBeLessThanOrEqual(chat.x + 1);
  expect(table.width).toBeGreaterThan(chat.width);
  await button(page, 'Expand to full chat').click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(input).toHaveText('Show West deals');
  await expect(page.locator('#assistant')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const [greeting, composer] = await Promise.all([
    page.locator('#chat-greeting').boundingBox(), page.locator('.composer').boundingBox(),
  ]);
  const body = await page.locator('.chat-body').boundingBox();
  expect(Math.abs(greeting.x - composer.x)).toBeLessThan(1);
  expect(Math.abs((composer.x + composer.width / 2) - (body.x + body.width / 2))).toBeLessThan(1);
  expect(composer.width).toBeGreaterThan(760);
  await input.press('Enter');
  await expect(page.locator('.agent-message')).toHaveCSS('font-size', '17px');
});

test('dragging the simulation control attaches a named component and keeps its action paused', async ({ page }) => {
  await openDashboard(page);
  const source = button(page, 'Simulate sales');
  const target = button(page, 'Open Julie');
  const [origin, destination] = await Promise.all([source.boundingBox(), target.boundingBox()]);
  await drag(page, { x: origin.x + origin.width / 2, y: origin.y + origin.height / 2 },
    { x: destination.x + destination.width / 2, y: destination.y + destination.height / 2 });
  await expect(page.locator('#chat-input .component-chip')).toHaveText('Simulate sales');
  await expect(source).toHaveAttribute('aria-pressed', 'false');
});

test('dashboard drops stay inline and Julie’s reply text is selectable', async ({ page }) => {
  const input = await openJulie(page);
  await input.fill('How does this work?');
  const composer = page.locator('#assistant .composer');
  const before = await composer.boundingBox();
  const source = await button(page, 'Simulate sales').boundingBox();
  const caret = await input.evaluate(node => {
    const range = document.createRange();
    range.setStart(node.firstChild, 9);
    const rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y + rect.height / 2 };
  });
  await drag(page, { x: source.x + source.width / 2, y: source.y + source.height / 2 }, caret);
  const chip = input.locator('.component-chip');
  await expect(chip).toHaveText('Simulate sales');
  await expect(chip).toHaveCSS('font-size', await input.evaluate(node => getComputedStyle(node).fontSize));
  expect((await composer.boundingBox()).height).toBe(before.height);
  const aroundChip = node => [node.previousSibling.textContent, node.nextSibling.textContent];
  expect(await chip.evaluate(aroundChip)).toEqual(['How does ', 'this work?']);
  await page.reload();
  await button(page, 'Open Julie').click();
  await expect(chip).toBeVisible();
  expect(await chip.evaluate(aroundChip)).toEqual(['How does ', 'this work?']);

  await button(page, 'Send message').click();
  const sentChip = page.locator('.user-message .component-chip');
  await expect(sentChip).toBeVisible();
  expect(await sentChip.evaluate(aroundChip)).toEqual(['How does ', 'this work?']);
  const sentence = page.locator('.agent-message .reply-text p');
  await expect(sentence).toContainText('5–15 seconds');
  const summary = page.getByText(/^Thought for /);
  await expect(summary.locator('..')).not.toHaveAttribute('open', '');
  await summary.click();
  await expect(summary.locator('..')).toContainText('Sphere guide');
  await summary.click();
  const from = await sentence.locator('strong').first().boundingBox();
  await drag(page, { x: from.x + 1, y: from.y + from.height / 2 },
    { x: from.x + from.width - 1, y: from.y + from.height / 2 });
  expect(await page.evaluate(() => window.getSelection().toString())).toContain('Simulate sale');
  await expect(page.locator('.context-ghost')).toHaveCount(0);
});

test('an inline attachment leaves the composer height stable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const input = await openJulie(page);
  const composer = page.locator('#assistant .composer');
  const before = await composer.boundingBox();
  await page.locator('#assistant input[type=file]').setInputFiles({
    name: 'Example.csv', mimeType: 'text/csv', buffer: Buffer.from('Customer,Revenue\nAtlas,2500'),
  });
  const chip = input.locator('.component-chip');
  await expect(chip).toHaveCSS('font-size', await input.evaluate(node => getComputedStyle(node).fontSize));
  expect((await composer.boundingBox()).height).toBe(before.height);
  await button(page, 'Remove Example.csv').click();
  await expect(chip).toHaveCount(0);
  expect((await composer.boundingBox()).height).toBe(before.height);
});

test('a multiline draft grows the popover downward until it reaches the viewport edge', async ({ page }) => {
  const input = await openJulie(page);
  const popover = page.locator('#chat-popover');
  await input.fill('Hi');
  await input.press('Enter');
  await expect(popover.getByRole('log').getByText('Hey! What can I help you with?', { exact: true })).toBeVisible();

  const composer = popover.locator('.composer');
  await input.fill('First line');
  const before = await composer.boundingBox();
  const original = await popover.boundingBox();
  await input.fill('First line\nSecond line\nThird line');
  await expect.poll(async () => (await popover.boundingBox()).height).toBeGreaterThan(original.height);
  expect((await composer.boundingBox()).y).toBeCloseTo(before.y, 0);
  expect((await popover.boundingBox()).y).toBeCloseTo(original.y, 0);

  await input.fill('First line');
  await expect.poll(async () => (await popover.boundingBox()).height).toBe(original.height);
  const header = await popover.getByRole('heading', { name: 'Julie' }).boundingBox();
  await drag(page, { x: header.x + 8, y: header.y + 8 }, { x: header.x + 8, y: header.y + 180 });
  const bottomPinned = await popover.boundingBox();
  await input.fill('First line\nSecond line\nThird line');
  await expect.poll(async () => (await popover.boundingBox()).height).toBeGreaterThan(bottomPinned.height);
  const grown = await popover.boundingBox();
  expect(grown.y + grown.height).toBeCloseTo(bottomPinned.y + bottomPinned.height, 0);
  expect(grown.y).toBeLessThan(bottomPinned.y);
  await expect(input).toBeFocused();

  await button(page, 'Resize chat').press('ArrowUp');
  await expect.poll(async () => (await popover.boundingBox()).height).toBe(grown.height + 24);
  await input.fill('First line');
  await expect.poll(async () => (await popover.boundingBox()).height).toBe(bottomPinned.height + 24);
});

test('the first wrapped line keeps the composer top steady in split and full chat', async ({ page }) => {
  const input = await openJulie(page);
  await input.fill('Hi');
  await input.press('Enter');
  await expect(page.getByRole('log').getByText('Hey! What can I help you with?', { exact: true })).toBeVisible();

  for (const mode of ['Show chat beside dashboard', 'Expand to full chat']) {
    await button(page, mode).click();
    const composer = page.locator('#assistant .composer');
    await input.fill('First line');
    await expect(composer).toHaveCSS('--draft-growth', '0px');
    const before = await composer.boundingBox();
    await input.fill('First line\nSecond line');
    await expect.poll(async () => (await composer.boundingBox()).height).toBeGreaterThan(before.height);
    await expect.poll(async () => Math.abs((await composer.boundingBox()).y - before.y)).toBeLessThan(1);
  }
});

test('copying a chat bubble drops layout breaks and preserves typed line breaks', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const input = await openJulie(page);
  await button(page, 'Deals over $20k').click();
  const bubble = page.locator('.user-message > p');
  await expect(page.locator('.agent-message .reply-text p')).toBeVisible();

  const copy = (message, { start = 0, throughReply = false } = {}) => message.evaluate(async (node, options) => {
    await navigator.clipboard.writeText('');
    const selection = window.getSelection();
    const end = options.throughReply
      ? node.parentElement.nextElementSibling.querySelector('.reply-text p').firstChild
      : node.nextElementSibling;
    selection.setBaseAndExtent(node.firstChild, options.start, end, options.throughReply ? 4 : 0);
    document.execCommand('copy');
    return navigator.clipboard.readText();
  }, { start, throughReply });

  expect(await copy(bubble)).toBe('Deals over $20k');
  expect(await copy(bubble, { start: 6 })).toBe('over $20k');
  expect(await copy(bubble, { throughReply: true })).toMatch(/^Deals over \$20k\n+\S/);

  const multiline = 'Deals over $20k\nin West';
  await input.fill(multiline);
  await input.press('Enter');
  await expect(page.locator('.agent-message .reply-text p')).toHaveCount(2);
  expect(await copy(bubble.last())).toBe(multiline);
});

test('starting simulation requires confirmation while pausing it is immediate', async ({ page }) => {
  await openDashboard(page);
  const trigger = button(page, 'Simulate sales');
  const decisions = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/simulation') decisions.push(request.postDataJSON().running);
  });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Start sales simulation?' });
  await expect(dialog).toContainText('5–15 seconds');
  await expect(dialog).toContainText('stay in the transaction history');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(decisions).toEqual([]);
  await trigger.click();
  await dialog.getByRole('button', { name: 'Start simulation' }).click();
  const pause = button(page, 'Pause simulation');
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await pause.click();
  await expect(trigger).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog).toBeHidden();
  expect(decisions).toEqual([true, false]);
});

test('the tutorial steps move focus to different dashboard controls', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#globe')).toHaveClass(/tour-target/);
  await button(page, 'Next').click();
  await expect(page.locator('#chart-views')).toHaveClass(/tour-target/);
  await expect(page.locator('#globe')).not.toHaveClass(/tour-target/);
  await expect(page.locator('#chart-views button').first()).toBeFocused();
});

test('phone-width metrics stay on one line and Julie’s controls fit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openJulie(page);
  const fits = await page.evaluate(() => {
    const metric = document.querySelector('.metric-value');
    const toolbar = document.querySelector('.assistant-toolbar');
    return {
      metric: getComputedStyle(metric).whiteSpace,
      toolbar: toolbar.scrollWidth <= toolbar.clientWidth,
    };
  });
  expect(fits).toEqual({ metric: 'nowrap', toolbar: true });
});
