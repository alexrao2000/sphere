import { expect, test } from '@playwright/test';
import { usdCents } from '../shared/money.ts';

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

async function center(locator) {
  const { x, y, width, height } = await locator.boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
}

for (const { name, viewport, reducedMotion } of [
  { name: 'desktop', viewport: { width: 1320, height: 850 }, reducedMotion: 'no-preference' },
  { name: 'phone with reduced motion', viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' },
]) {
  test(`the globe and panels appear only when painted on ${name}`, { tag: '@ui-regression' }, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion });
    await page.addInitScript(() => {
      window.salesArrival = [];
      let globePainted = false;
      for (const [prototype, method] of [
        [WebGLRenderingContext.prototype, 'drawArrays'],
        [CanvasRenderingContext2D.prototype, 'putImageData'],
      ]) {
        const draw = prototype[method];
        prototype[method] = function (...args) {
          draw.apply(this, args);
          if (this.canvas.parentElement?.id === 'earth') globePainted = true;
        };
      }
      new MutationObserver(records => {
        for (const { target, attributeName, oldValue } of records) {
          if (oldValue === null || target.hasAttribute(attributeName)) continue;
          const layer = attributeName === 'data-starting' ? target.id : target.dataset.layoutRow;
          const ready = layer === 'earth' ? globePainted : Boolean(target.querySelector({
            metrics: '[data-metric]:not(:empty)',
            activity: '[data-point], .chart-empty',
            transactions: '[data-sale-index], .empty-table',
          }[layer]));
          window.salesArrival.push([layer, ready, target.getAnimations().length > 0]);
        }
      }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-starting', 'data-pending'] });
    });

    function hold(path) {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const routeReady = page.route(path, async route => {
        await gate;
        await route.continue();
      });
      return { release, routeReady };
    }

    const app = hold('**/app.js');
    const feed = hold('**/api/events');
    const texture = hold('**/blue-marble.jpg');
    await Promise.all([app.routeReady, feed.routeReady, texture.routeReady]);
    try {
      const linked = reducedMotion === 'no-preference';
      await page.goto(linked ? '/?view=transactions&country=India#transactions-heading' : '/', { waitUntil: 'commit' });
      const layout = page.locator('#dashboard-content');
      const earth = page.locator('#earth');
      const panels = ['metrics', 'activity', 'transactions'].map(layer => layout.locator(`[data-layout-row=${layer}]`));
      await expect(page.locator('#atmosphere')).toHaveCSS('background-color', 'rgb(17, 35, 64)');
      await expect(earth).toBeHidden();
      for (const panel of panels) await expect(panel).toBeHidden();

      const textureRequested = page.waitForRequest('**/blue-marble.jpg');
      const feedRequested = page.waitForRequest('**/api/events');
      app.release();
      await Promise.all([textureRequested, feedRequested]);
      await expect(earth).toBeHidden();
      for (const panel of panels) {
        await expect(panel).toBeHidden();
        await expect(panel).toHaveAttribute('inert', '');
      }
      await expect(page.locator('#tour')).toBeHidden();
      await expect(layout).toHaveAttribute('aria-busy', 'true');

      if (reducedMotion === 'no-preference') {
        texture.release();
        await expect(earth).toBeVisible();
        for (const panel of panels) await expect(panel).toBeHidden();
      }
      feed.release();
      await expect(layout).toHaveAttribute('aria-busy', 'false');
      await expect(page.locator('#transaction-rows tr[data-sale-index]').first()).toBeVisible();
      for (const panel of panels) await expect(panel).toBeVisible();
      if (linked) {
        await expect(page.locator('#transaction-rows tr[data-sale-index]').first()).toContainText('India');
        await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeFocused();
      }
      if (reducedMotion === 'reduce') {
        await expect(earth).toBeHidden();
        texture.release();
        await expect(earth).toBeVisible();
      }
      await expect(page.locator('#sales-loading-status')).toHaveText('Sales loaded.');
      const order = reducedMotion === 'no-preference'
        ? ['earth', 'metrics', 'activity', 'transactions']
        : ['metrics', 'activity', 'transactions', 'earth'];
      expect(await page.evaluate(() => window.salesArrival)).toEqual(
        order.map(layer => [layer, true, reducedMotion === 'no-preference']),
      );
    } finally {
      app.release();
      feed.release();
      texture.release();
    }
  });
}

test('the linked Transactions view loads while Julie restores chat history', { tag: '@ui-regression' }, async ({ page }) => {
  let releaseHistory;
  const historyGate = new Promise(resolve => { releaseHistory = resolve; });
  await page.route('**/api/chat/history', async route => {
    await historyGate;
    await route.continue();
  });

  const historyRequest = page.waitForRequest('**/api/chat/history');
  await page.goto('/?view=transactions&country=India#transactions-heading', { waitUntil: 'commit' });
  try {
    await historyRequest;
    await expect(page.locator('#dashboard-content')).toHaveAttribute('aria-busy', 'false', { timeout: 3000 });
    await expect(page.locator('#active-filters')).toContainText('Country · India');
    await expect(page.locator('#transaction-rows tr[data-sale-index]').first()).toContainText('India');
  } finally {
    releaseHistory();
  }

  await button(page, 'Dismiss tour').click();
  await button(page, 'Open Julie').click();
  await expect(page.getByRole('textbox', { name: 'Ask about your sales' })).toBeVisible();
});

test('Julie understands an introduction follow-up after reopening the chat', async ({ page }) => {
  const input = await openJulie(page);
  const replies = page.locator('#assistant .agent-message');
  for (const [index, message] of ["What's your name?", "You don't know your own name?"].entries()) {
    await input.fill(message);
    await input.press('Enter');
    const reply = replies.nth(index);
    await expect(reply.locator('.reply-text')).toHaveText('I’m Julie, your sales assistant in Sphere.');
    await expect(reply.locator('.reply-head')).toBeHidden();
    await expect(reply.locator('.decision-trace')).toBeHidden();
  }
  await expect(replies.last()).not.toHaveAttribute('aria-busy');
  await page.reload();
  await button(page, 'Open Julie').click();
  await expect(replies).toHaveCount(2);
  await input.fill('Julia huh');
  await input.press('Enter');
  await expect(replies.last().locator('.reply-text')).toHaveText('It’s Julie.');
  await expect(replies.last().locator('.reply-head')).toBeHidden();
  await expect(replies.last().locator('.decision-trace')).toBeHidden();
  await button(page, 'Conversation history').click();
  await expect(button(page, 'Meet Julie')).toBeVisible();
});

test('sandbox changes show a review card with an explicit approval action', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const input = await openJulie(page);
  const before = await page.request.get('/api/snapshot').then(response => response.json());
  const source = before.transactions[0];
  const ask = async message => {
    await input.fill(message);
    await input.press('Enter');
  };
  await ask(`Change the amount on the latest deal for ${source.customer} to 850 in the sandbox`);
  const edit = page.getByRole('region', { name: 'Sandbox edit' });
  await expect(edit).toContainText(source.customer);
  await expect(edit).toContainText('Before');
  await expect(edit).toContainText('After');
  await expect(edit).toContainText('850.00');
  await expect(edit.getByRole('button', { name: 'Apply in sandbox' })).toBeVisible();
  await edit.getByRole('button', { name: 'Apply in sandbox' }).click();
  await expect(edit.getByRole('status')).toHaveText('Applied in sandbox');
  await ask(`Delete the latest deal for ${source.customer} in the sandbox`);
  const deletion = page.getByRole('region', { name: 'Sandbox deletion' });
  await expect(deletion).toContainText('850.00');
  await deletion.getByRole('button', { name: 'Cancel sandbox plan' }).click();
  await expect(deletion.getByRole('status')).toHaveText('Cancelled');
  await ask('Show sandbox changes');
  await expect(page.getByRole('list', { name: 'Sandbox changes' })).toContainText('Edited');
  const after = await page.request.get('/api/snapshot').then(response => response.json());
  expect(after.transactions).toEqual(before.transactions);
});

test('Julie shimmers while waiting and presents a stable elapsed-time disclosure', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const input = await openJulie(page);
  const waiting = Promise.withResolvers();
  await page.route('**/api/chat', async route => {
    await waiting.promise;
    await route.continue();
  });
  await input.fill('What is our total revenue?');
  await input.press('Enter');
  const response = page.locator('.agent-message').last();
  const thinking = response.locator('.reply-thinking');
  const disclosure = response.locator('.decision-trace');
  const summary = disclosure.locator('summary');
  try {
    await expect(thinking).toHaveText('Thinking…');
    await expect(thinking.locator('span')).toHaveCSS('animation-name', 'reply-thinking-shimmer');
    await expect(disclosure).toBeHidden();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(thinking.locator('span')).toHaveCSS('animation-name', 'none');
  } finally {
    waiting.resolve();
  }
  await expect(thinking).toBeHidden();
  await expect(summary).toHaveText(/^Thought for /);
  await expect(disclosure).not.toHaveAttribute('open');
  await summary.press('Enter');
  await expect(disclosure).toHaveAttribute('open', '');
  await expect(disclosure.getByRole('list', { name: 'Activity steps' }).getByRole('listitem')).toHaveText([
    'Looked up transactions across all dates and regions.',
    'Summed the deal amounts.',
    'Used fixed demo exchange rates for USD equivalents.',
  ]);
});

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
  expect(motion).toEqual({ star: 'tab-star-arrive, star-twinkle', indicator: 'left, width', slide: 1 });
  await expect.poll(() => tabs.evaluate(nav => getComputedStyle(nav, '::before').left)).toBe(
    await chat.evaluate(link => `${link.offsetLeft}px`),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overview = header.getByRole('link', { name: 'Overview', exact: true });
  await overview.click();
  expect(await overview.evaluate(link => getComputedStyle(link, '::after').animationName)).toBe('none');
  await button(page, 'Open Julie').click();
  const shortcut = button(page, 'I’d like to log a new transaction.');
  await expect(shortcut).toBeVisible();
  const alignment = await shortcut.evaluate(element => {
    const textLeft = node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().left;
    };
    const star = getComputedStyle(element, '::before');
    const paneLeft = element.closest('.chat-body').getBoundingClientRect().left;
    const starLeft = element.getBoundingClientRect().left + parseFloat(star.insetInlineStart);
    return {
      first: textLeft(element), next: textLeft(element.nextElementSibling),
      position: star.position, clearance: starLeft - paneLeft,
    };
  });
  expect(alignment.position).toBe('absolute');
  expect(alignment.clearance).toBeGreaterThanOrEqual(15);
  expect(alignment.first).toBeCloseTo(alignment.next, 0);
  expect(await shortcut.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await shortcut.evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('star-twinkle');
});

test('header tabs slide up before disappearing when the pointer leaves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDashboard(page);
  const tabs = page.locator('.top-tabs');
  await page.locator('.topbar').hover();
  await expect(tabs).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await tabs.evaluate(nav => {
    const slot = nav.parentElement;
    window.tabExit = new Promise(resolve => {
      nav.addEventListener('transitionrun', event => {
        if (event.target !== nav || event.propertyName !== 'transform') return;
        const slide = nav.getAnimations().find(animation => animation.transitionProperty === 'transform');
        slide.currentTime = slide.effect.getTiming().duration / 3;
        const distance = nav.getBoundingClientRect().bottom - slot.getBoundingClientRect().top;
        const opacity = getComputedStyle(nav).opacity;
        slide.finish();
        resolve({ distance, opacity });
      });
    });
  });
  await page.mouse.move(680, 220);
  const halfway = await page.evaluate(() => window.tabExit);
  expect(halfway.distance).toBeGreaterThan(0);
  expect(halfway.distance).toBeLessThan((await tabs.boundingBox()).height);
  expect(halfway.opacity).toBe('1');
  await expect(tabs).toHaveCSS('pointer-events', 'none');
});

test('header tabs stay open for 500 ms after the pointer leaves', async ({ page }) => {
  await openDashboard(page);
  await page.clock.install();
  const header = page.locator('.topbar');
  const tabs = header.locator('.top-tabs');
  await header.hover();
  await expect(tabs).toHaveCSS('pointer-events', 'auto');

  await page.mouse.move(680, 220);
  await page.clock.runFor(250);
  await expect(tabs).toHaveCSS('pointer-events', 'auto');
  await header.hover();
  await expect(header).not.toHaveAttribute('data-tabs-hover-grace', '');

  await page.mouse.move(680, 220);
  await page.clock.runFor(350);
  await expect(tabs).toHaveCSS('pointer-events', 'auto');
  await page.clock.runFor(180);
  await expect(tabs).toHaveCSS('pointer-events', 'none');

  await header.hover();
  await expect(tabs).toHaveCSS('pointer-events', 'auto');
});

test('header tabs stay clipped outside hover and keyboard focus, even after a page drag', async ({ page }) => {
  await openDashboard(page);
  const tabs = page.locator('.top-tabs');
  const tabsAreExposed = () => page.locator('.top-tabs-slot').evaluate(slot =>
    slot.firstElementChild.getBoundingClientRect().bottom > slot.getBoundingClientRect().top);
  const backgroundEffects = button(page, 'Background effects');
  await backgroundEffects.click();
  await expect.poll(tabsAreExposed).toBe(true);
  await expect(tabs).toHaveCSS('pointer-events', 'auto');
  await drag(page, { x: 850, y: 92 }, { x: 850, y: 180 });
  await expect.poll(tabsAreExposed).toBe(false);
  await expect(tabs).toHaveCSS('pointer-events', 'none');
  await backgroundEffects.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('link', { name: 'Chat', exact: true })).toBeFocused();
  await expect.poll(tabsAreExposed).toBe(true);
  await expect(tabs).toHaveCSS('pointer-events', 'auto');
});

test('dropdowns align to the trigger and search by typing', { tag: '@ui-regression' }, async ({ page }) => {
  await openDashboard(page);
  const trigger = button(page, 'Country: All Countries');
  await trigger.click();
  const search = page.getByRole('combobox', { name: 'Search Country' });
  await search.fill('cote ivoire');
  await expect(page.getByRole('option', { name: /Côte d’Ivoire|Côte d'Ivoire|Ivory Coast/ })).toBeVisible();
  const [control, menu] = await Promise.all([trigger.boundingBox(), page.locator('#sphere-select-menu').boundingBox()]);
  expect(Math.abs(menu.x - control.x)).toBeLessThan(1);
  expect(Math.abs(menu.width - control.width)).toBeLessThan(1);
  await search.press('ArrowDown');
  await search.press('Enter');
  const selectedTrigger = page.getByRole('button', { name: /^Country: (?!All Countries)/ });
  await selectedTrigger.click();
  const list = page.getByRole('listbox');
  const check = list.getByRole('option', { selected: true }).locator('.select-check');
  const initialScroll = await list.evaluate(node => node.scrollTop);
  await list.evaluate(node => { node.scrollTop += 32; });
  await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(initialScroll);
  await expect(check).toBeInViewport();
  const clearance = await check.evaluate(icon => {
    const viewport = icon.closest('.select-options');
    const edge = viewport.getBoundingClientRect().left + viewport.clientLeft + viewport.clientWidth;
    return edge - icon.getBoundingClientRect().right;
  });
  expect(clearance).toBeGreaterThanOrEqual(16);
});

test('scatter defaults to company dates, with an optional transaction count axis', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  const plot = page.getByRole('group', { name: 'Activity chart' });
  await button(page, 'Scatter').click();
  await button(page, 'Date Range: Last 12 Weeks').click();
  await page.getByRole('option', { name: 'All Time', exact: true }).click();
  await expect(plot.locator('.scatter-point')).toHaveCount(new Set(snapshot.transactions.map(row => `${row.date.slice(0, 10)}:${row.customer}`)).size);
  await expect(plot.locator('.scatter-x-title')).toHaveText('Date (UTC)');
  await expect(plot.locator('.scatter-point').first()).not.toHaveAttribute('title');
  await expect(plot.locator('.scatter-x-ticks span').last()).toHaveCSS('white-space', 'nowrap');
  await expect(plot.locator('.scatter-y-title')).toHaveText('Revenue (USD)');
  const xLabel = await plot.locator('.scatter-x-ticks span').first().boundingBox();
  const zero = await plot.locator('.scatter-y-ticks span').first().boundingBox();
  expect(xLabel.x - (zero.x + zero.width)).toBeGreaterThanOrEqual(10);
  expect(xLabel.y - (zero.y + zero.height)).toBeGreaterThanOrEqual(3);
  const activityGeometry = () => plot.evaluate(node => ({
    height: node.closest('.revenue-card').offsetHeight,
    plotHeight: node.offsetHeight,
    transactionsTop: document.getElementById('transactions').offsetTop,
  }));
  const steady = await activityGeometry();

  await button(page, 'Client: Find a client').click();
  await page.getByRole('combobox', { name: 'Search Client' }).fill('beacon west');
  await page.getByRole('option', { name: 'Beacon West', exact: true }).click();
  const companyDots = plot.getByRole('button', { name: /^Beacon West,/ });
  const deals = snapshot.transactions.filter(row => row.customer === 'Beacon West');
  const dates = [...new Set(deals.map(deal => deal.date.slice(0, 10)))].sort();
  await expect(plot.locator('.scatter-point[data-client-match]')).toHaveCount(dates.length);
  expect((await companyDots.first().boundingBox()).x).toBeLessThan((await companyDots.last().boundingBox()).x);
  await expect(page.locator('#chart-readout')).toContainText(`${deals.length} transactions`);
  expect(await activityGeometry()).toEqual(steady);
  const readout = await page.locator('#chart-readout').boundingBox();
  const drillDown = await button(page, 'Show transactions').boundingBox();
  expect(drillDown.y).toBeGreaterThanOrEqual(readout.y + readout.height);
  const clearSelection = button(page, 'Clear chart selection');
  await clearSelection.scrollIntoViewIfNeeded();
  expect(await clearSelection.evaluate(control => {
    const { x, y, width, height } = control.getBoundingClientRect();
    return control.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);

  const axis = page.getByRole('group', { name: 'X-Axis' });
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
  await expect(button(page, 'Group By: Week')).toBeVisible();
  await button(page, 'Group By: Week').click();
  await page.getByRole('option', { name: 'Client', exact: true }).click();
  await expect(plot.locator('.bar-point')).toHaveCount(new Set(snapshot.transactions.map(row => row.customer)).size);
  await expect(plot.getByText('Beacon West', { exact: true })).toHaveAttribute('title', 'Beacon West');
});

test('the last hovered scatter point stays in the readout and can be dismissed', async ({ page }) => {
  await openDashboard(page);
  await button(page, 'Scatter').click();
  const plot = page.getByRole('group', { name: 'Activity chart' });
  await plot.scrollIntoViewIfNeeded();
  const dots = plot.locator('.scatter-point');
  const visibleDots = await dots.evaluateAll(marks => marks.flatMap((mark, index) => {
    const { x, y, width, height } = mark.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === mark ? [index] : [];
  }));
  const first = dots.nth(visibleDots[0]);
  await first.hover();
  const detail = page.locator('#chart-detail');
  const readout = page.locator('#chart-readout');
  const before = await readout.innerText();
  await expect(first).toHaveAttribute('data-chart-preview', '');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await readout.hover();
  await expect.poll(() => readout.innerText()).toBe(before);

  const last = dots.nth(visibleDots.at(-1));
  await last.hover();
  await expect(last).toHaveAttribute('data-chart-preview', '');
  await expect(first).not.toHaveAttribute('data-chart-preview');
  await expect.poll(() => readout.innerText()).not.toBe(before);
  await readout.hover();
  const label = await detail.locator('#chart-detail-label').textContent();
  const chartHeight = await page.locator('.revenue-card').evaluate(card => card.offsetHeight);
  const close = button(page, 'Close chart details');
  expect((await center(close)).x).toBeGreaterThan((await center(readout)).x);
  await button(page, 'Show transactions').click();
  await expect(page.locator('#active-filters')).toContainText(label);
  await close.click();
  await expect(detail).toBeHidden();
  expect(await page.locator('.revenue-card').evaluate(card => card.offsetHeight)).toBe(chartHeight);
  await last.hover();
  await expect(detail).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
});

test('a hovered chart mark compares beside the selection without moving the footer', async ({ page }) => {
  await openDashboard(page);
  const marks = page.locator('.bar-point');
  const first = marks.first();
  const last = marks.last();
  const firstLabel = (await first.getAttribute('aria-label')).split(', ')[0];
  const lastLabel = (await last.getAttribute('aria-label')).split(', ')[0];
  const selected = page.locator('#chart-readout');
  const preview = page.locator('#chart-compare-readout');
  await first.click();
  const footer = page.locator('#chart-detail');
  const height = await footer.evaluate(node => node.offsetHeight);
  await expect(preview).toBeHidden();
  await last.hover();
  await expect(selected).toContainText(firstLabel);
  await expect(preview).toContainText(lastLabel);
  const [left, right] = await Promise.all([selected.boundingBox(), preview.boundingBox()]);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  expect(Math.abs(left.y - right.y)).toBeLessThan(2);
  await preview.hover();
  await expect(preview).toContainText(lastLabel);
  expect(await footer.evaluate(node => node.offsetHeight)).toBe(height);

  await button(page, 'Show transactions').click();
  await expect(page.locator('#active-filters')).toContainText(firstLabel);
  await first.hover();
  await expect(preview).toBeHidden();
  await expect(selected).toContainText(firstLabel);
});

test('Show transactions scrolls smoothly and respects reduced motion', { tag: '@ui-regression' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDashboard(page);
  const heading = page.getByRole('heading', { name: 'Transactions', exact: true });
  const scrolls = [];
  await page.exposeFunction('recordTransactionScroll', behavior => scrolls.push(behavior));
  await heading.evaluate(element => {
    const scroll = element.scrollIntoView.bind(element);
    element.scrollIntoView = options => {
      window.recordTransactionScroll(options.behavior);
      scroll(options);
    };
  });

  for (const [index, motion, behavior] of [[0, 'no-preference', 'smooth'], [1, 'reduce', 'instant']]) {
    await page.emulateMedia({ reducedMotion: motion });
    await page.locator('.bar-point').nth(index).click();
    await button(page, 'Show transactions').click();
    await expect.poll(() => scrolls[index]).toBe(behavior);
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
  }
});

test('annotation actions follow the selected mark through hover, right click, and keyboard use', async ({ page }) => {
  await openDashboard(page);
  const marks = page.locator('.bar-point');
  const first = marks.first();
  const second = marks.last();
  await first.hover();
  const add = button(page, 'Add note');
  await expect(add).toBeHidden();
  await first.click();
  await expect(add).toBeVisible();
  const anchor = await center(add);
  const mark = await first.boundingBox();
  expect(anchor.y).toBeLessThanOrEqual(mark.y);
  expect(mark.y - anchor.y).toBeLessThan(12);
  expect(anchor.x).toBeGreaterThan(mark.x + mark.width);
  expect(anchor.x - mark.x - mark.width).toBeLessThan(35);
  await second.hover();
  expect(await center(add)).toEqual(anchor);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Chart note' });
  const firstLabel = (await first.getAttribute('aria-label')).split(', ')[0];
  await expect(dialog.locator('#chart-note-point')).toHaveText(firstLabel);
  await expect(button(page, 'Save note')).toHaveText('');
  await expect(button(page, 'Save note')).toBeDisabled();
  await expect(button(page, 'Remove note')).toBeHidden();
  await button(page, 'Close chart note').click();

  await second.click({ button: 'right' });
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  expect((await center(add)).x).not.toBe(anchor.x);
  await second.press('Alt+Enter');
  const secondLabel = (await second.getAttribute('aria-label')).split(', ')[0];
  await expect(dialog.locator('#chart-note-point')).toHaveText(secondLabel);
  await dialog.getByRole('textbox', { name: 'Note' }).fill('Verify this week’s renewal.');
  await button(page, 'Save note').click();
  await expect(second).toHaveAttribute('data-chart-note', '');
  await expect(first).not.toHaveAttribute('data-chart-note');
  await expect(second.locator('.chart-note-badge')).toBeHidden();
  await button(page, 'Clear chart selection').click();
  await expect(second.locator('.chart-note-badge svg')).toBeVisible();
  await expect(second).toHaveAccessibleDescription('Has a chart note. Select this point to read it.');
});

test('an outside click clears chart selection with or without the note editor', async ({ page }) => {
  await openDashboard(page);
  const bar = page.locator('.bar-point').first();
  const icon = button(page, 'Add note');
  const detail = page.locator('#chart-detail');
  await bar.click();
  await expect(icon).toBeVisible();
  await page.mouse.click(14, 120);
  await expect(bar).toHaveAttribute('aria-pressed', 'false');
  await expect(icon).toBeHidden();
  await expect(detail).toBeHidden();

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await bar.click();
  await icon.click();
  const dialog = page.getByRole('dialog', { name: 'Chart note' });
  const note = dialog.getByRole('textbox', { name: 'Note' });
  await note.fill('Draft to discard.');
  await note.click();
  await expect(dialog).toBeVisible();
  await drag(page, await center(note), { x: 14, y: 120 });
  await expect(dialog).toBeVisible();
  await dialog.evaluate(editor => {
    editor.addEventListener('click', () => {
      const animation = editor.getAnimations().find(item => item.id === 'chart-note-dismiss');
      if (!animation) return;
      animation.pause();
      const measure = time => {
        animation.currentTime = time;
        return {
          width: editor.getBoundingClientRect().width,
          opacity: Number(getComputedStyle(editor).opacity),
          glyphOpacity: Number(getComputedStyle(editor.querySelector('.chart-note-opening-icon')).opacity),
        };
      };
      const duration = animation.effect.getTiming().duration;
      window.noteDismissal = [measure(0), measure(duration / 2), measure(duration)];
      animation.finish();
    }, { once: true });
  });
  await page.mouse.click(14, 120);
  const [open, shrinking, gone] = await page.evaluate(() => window.noteDismissal);
  expect(shrinking.width).toBeGreaterThan(0);
  expect(shrinking.width).toBeLessThan(open.width);
  expect(gone.width).toBeCloseTo(0);
  expect(gone.opacity).toBe(0);
  expect([open.glyphOpacity, shrinking.glyphOpacity, gone.glyphOpacity]).toEqual([0, 0, 0]);
  await expect(dialog).toBeHidden();
  await expect(bar).toHaveAttribute('aria-pressed', 'false');
  await expect(icon).toBeHidden();
  await expect(detail).toBeHidden();

  await bar.click();
  await icon.click();
  await expect(note).toHaveValue('');
});

test('the note button meets the point corner and refracts only the dots behind its glass', async ({ page }) => {
  await openDashboard(page);
  await button(page, 'Scatter').click();
  const dots = page.locator('.scatter-point');
  const point = dots.nth(0);
  const behind = dots.nth(1);
  const outside = dots.nth(2);
  await page.locator('.scatter-area').evaluate(area => {
    const marks = area.querySelectorAll('.scatter-position');
    for (const [index, offset] of [0, 25, 80].entries()) {
      marks[index].style.setProperty('--x', `calc(28% + ${offset}px)`);
      marks[index].style.setProperty('--y', `calc(48% + ${offset}px)`);
    }
  });

  const initial = await behind.boundingBox();
  await point.evaluate(mark => mark.click());
  const action = button(page, 'Add note');
  await expect(action).toBeVisible();
  const origin = await center(point);
  const lens = await action.boundingBox();
  expect(lens.x - origin.x).toBeCloseTo(10, 0);
  expect(origin.y - lens.y - lens.height).toBeCloseTo(10, 0);
  await expect(behind).toHaveAttribute('data-note-refraction', '');
  expect(await behind.evaluate(mark => getComputedStyle(mark, '::after').translate)).not.toBe('none');
  expect(await behind.boundingBox()).toEqual(initial);
  await expect(point).not.toHaveAttribute('data-note-refraction');
  await expect(outside).not.toHaveAttribute('data-note-refraction');
  await action.click();
  const dialog = page.getByRole('dialog', { name: 'Chart note' });
  const editor = await dialog.boundingBox();
  expect(editor.x).toBeCloseTo(lens.x, 0);
  expect(editor.y + editor.height).toBeCloseTo(lens.y + lens.height, 0);
  expect(await behind.evaluate(mark => getComputedStyle(mark, '::after').translate)).toBe('none');
  const scroll = await page.evaluate(() => {
    const before = window.scrollY;
    window.scrollBy({ top: 90, behavior: 'instant' });
    return window.scrollY - before;
  });
  expect(scroll).toBeGreaterThan(0);
  await expect.poll(async () => (await dialog.boundingBox()).y).toBeCloseTo(editor.y - scroll, 0);
  const moved = await dialog.boundingBox();
  expect((await center(point)).y - moved.y - moved.height).toBeCloseTo(10, 0);
  await button(page, 'Close chart note').click();
  await button(page, 'Clear chart selection').click();
  await expect(behind).not.toHaveAttribute('data-note-refraction');
});

test('Julie retrieves saved chart notes by typed scope and by dragging the exact mark', async ({ page }) => {
  await openDashboard(page);
  const marks = page.locator('.bar-point');
  const first = marks.first();
  const second = marks.last();
  const firstNote = '<b>Renewal timing changed.</b>';
  const secondNote = 'Review the additional seats next quarter.';
  for (const [mark, content] of [[first, firstNote], [second, secondNote]]) {
    await mark.click();
    await button(page, 'Add note').click();
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill(content);
    await button(page, 'Save note').click();
    await expect(mark).toHaveAttribute('data-chart-note', '');
  }

  const launcher = button(page, 'Open Julie');
  await drag(page, await center(first), await center(launcher));
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  await expect(input.locator('.component-chip')).toBeVisible();
  await input.press('Enter');
  const lastReply = page.locator('#assistant .agent-message').last();
  const notes = lastReply.getByRole('region', { name: 'Chart notes' });
  await expect(notes).toContainText(firstNote);
  await expect(notes.locator('b')).toHaveCount(0);
  await expect(notes).not.toContainText(secondNote);

  await input.fill('List all chart notes');
  await input.press('Enter');
  await expect(notes).toContainText(firstNote);
  await expect(notes).toContainText(secondNote);
});

test('the compact note editor expands and collapses at its icon and respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDashboard(page);
  const bar = page.locator('.bar-point').first();
  await bar.click();
  const mark = await bar.boundingBox();
  const icon = button(page, 'Add note');
  const dialog = page.getByRole('dialog', { name: 'Chart note' });
  const bounds = await icon.boundingBox();
  await icon.evaluate(node => {
    node.addEventListener('click', () => {
      const editor = document.getElementById('chart-note-dialog');
      const animation = editor.getAnimations().find(item => item.id === 'chart-note-expand');
      animation.pause();
      const measure = time => {
        animation.currentTime = time;
        const { x, y, width, height } = editor.getBoundingClientRect();
        return { x, y, width, height };
      };
      const duration = animation.effect.getTiming().duration;
      window.noteExpansion = [measure(0), measure(duration / 2)];
      animation.finish();
    }, { once: true });
  });
  await icon.click();
  const [start, middle] = await page.evaluate(() => window.noteExpansion);
  const end = await dialog.boundingBox();
  for (const dimension of ['x', 'y', 'width', 'height']) expect(start[dimension]).toBeCloseTo(bounds[dimension], 0);
  expect(end.x).toBeCloseTo(mark.x + mark.width, 0);
  expect(end.y + end.height).toBeCloseTo(mark.y, 0);
  expect(middle.y).toBeLessThan(start.y);
  expect(middle.width).toBeGreaterThan(start.width);
  expect(middle.width).toBeLessThan(end.width);
  expect(middle.height).toBeGreaterThan(start.height);
  expect(middle.height).toBeLessThan(end.height);
  await expect(icon).toBeHidden();
  const note = dialog.getByRole('textbox', { name: 'Note' });
  await expect(note).toBeFocused();
  await expect(note).toHaveCSS('outline-style', 'none');
  await expect(note).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const writing = await note.boundingBox();
  expect(writing.x).toBeCloseTo(end.x + 1, 0);
  expect(writing.y).toBeCloseTo(end.y + 1, 0);
  expect(writing.width).toBeCloseTo(end.width - 2, 0);
  await expect(dialog.getByRole('heading')).toHaveCount(0);
  expect(end.height).toBeLessThan(225);
  expect((await note.boundingBox()).height).toBeGreaterThan(end.height / 2);

  await note.fill('Unsaved draft');
  await dialog.evaluate(editor => {
    editor.addEventListener('submit', () => {
      const animation = editor.getAnimations().find(item => item.id === 'chart-note-collapse');
      animation.pause();
      const measure = time => {
        animation.currentTime = time;
        const { x, y, width, height } = editor.getBoundingClientRect();
        return { x, y, width, height };
      };
      const duration = animation.effect.getTiming().duration;
      window.noteCollapse = [measure(0), measure(duration / 2), measure(duration)];
      animation.finish();
    }, { once: true });
  });
  await button(page, 'Close chart note').click();
  const [from, shrinking, landing] = await page.evaluate(() => window.noteCollapse);
  expect(shrinking.height).toBeGreaterThan(landing.height);
  expect(shrinking.height).toBeLessThan(from.height);
  for (const dimension of ['x', 'y', 'width', 'height']) expect(landing[dimension]).toBeCloseTo(bounds[dimension], 0);
  await expect(dialog).toBeHidden();
  await expect(icon).toBeVisible();
  await expect(icon).toBeFocused();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await icon.click();
  await expect(dialog).toBeVisible();
  await expect(note).toHaveValue('');
  expect(await dialog.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('pie slices can open client transactions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  const plot = page.getByRole('group', { name: 'Activity chart' });
  await button(page, 'Pie').click();
  await expect(plot.locator('.pie-slices')).toBeVisible();
  await button(page, 'Group By: Region').click();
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
  await expect(button(page, 'Group By: Week')).toBeVisible();
});

test('scoped pie defaults to clients and keeps an explicit grouping on geography changes', async ({ page }) => {
  await openDashboard(page);
  await button(page, 'Region: All Regions').click();
  await page.getByRole('option', { name: 'Territory · West', exact: true }).click();
  await button(page, 'Pie').click();
  const legend = page.locator('.pie-legend');
  await expect(button(page, 'Group By: Client')).toBeVisible();
  expect(await legend.locator('.pie-key').count()).toBeGreaterThan(1);
  await expect(legend.getByText('West', { exact: true })).toHaveCount(0);

  await button(page, 'Region: Territory · West').click();
  await page.getByRole('option', { name: 'All Regions', exact: true }).click();
  await expect(button(page, 'Group By: Region')).toBeVisible();
  await button(page, 'Group By: Region').click();
  await page.getByRole('option', { name: 'Sales Rep', exact: true }).click();
  await button(page, 'Region: All Regions').click();
  await page.getByRole('option', { name: 'Territory · West', exact: true }).click();
  await expect(button(page, 'Group By: Sales Rep')).toBeVisible();
});

test('pie rotates independently of legend order, and slice notes survive reload', async ({ page }) => {
  await openDashboard(page);
  await button(page, 'Pie').click();
  const pie = page.locator('.pie-slices');
  const legend = page.locator('.pie-legend');
  const keys = legend.locator('.pie-key');
  const first = await keys.first().locator('.pie-label').textContent();
  const second = await keys.nth(1).locator('.pie-label').textContent();
  const focusedKey = keys.filter({ hasText: first });
  await pie.scrollIntoViewIfNeeded();
  const disk = await pie.boundingBox();
  await drag(page, { x: disk.x + disk.width * .76, y: disk.y + disk.height * .5 },
    { x: disk.x + disk.width * .5, y: disk.y + disk.height * .76 });
  await expect(pie.locator('g')).not.toHaveCSS('rotate', '0deg');
  await expect(legend.locator('[aria-pressed=true]')).toHaveCount(0);
  await expect(keys.first()).toContainText(first);
  const origin = await keys.first().boundingBox();
  const destination = await keys.nth(1).boundingBox();
  await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
  await page.mouse.down();
  await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 8 });
  await expect(focusedKey).toHaveAttribute('data-item-preview', '');
  await page.mouse.up();
  await expect(keys.first()).toContainText(second);
  await expect(legend.locator('[aria-pressed=true]')).toHaveCount(0);

  await focusedKey.click();
  const chartHeight = await page.locator('.revenue-card').evaluate(card => card.offsetHeight);
  await button(page, 'Add note').click();
  const note = page.getByRole('textbox', { name: 'Note', exact: true });
  const text = 'Check the renewal next quarter.';
  await expect(note).toBeFocused();
  await expect(page.locator('#chart-note-count')).toHaveText('0 / 240');
  await note.fill(text);
  await expect(page.locator('#chart-note-count')).toHaveText(`${text.length} / 240`);
  await button(page, 'Save note').click();
  await expect(page.locator('#chart-note')).toHaveText('Check the renewal next quarter.');
  expect(await page.locator('.revenue-card').evaluate(card => card.offsetHeight)).toBe(chartHeight);
  await page.reload();
  await expect(keys.first()).toContainText(second);
  await expect(focusedKey).toHaveAttribute('data-chart-note', '');
  await focusedKey.click();
  await expect(page.locator('#chart-note')).toHaveText('Check the renewal next quarter.');
  await button(page, 'Edit note').click();
  await note.fill('Unsaved draft');
  await button(page, 'Close chart note').click();
  await expect(page.locator('#chart-note')).toHaveText(text);
  await button(page, 'Edit note').click();
  await expect(note).toHaveValue(text);
  await button(page, 'Remove note').click();
  await expect(focusedKey).not.toHaveAttribute('data-chart-note');
  await button(page, 'Clear chart selection').click();
  await expect(page.locator('#chart-detail')).toBeHidden();
  await expect(focusedKey).toBeFocused();
  await focusedKey.press('Enter');
  await button(page, 'Add note').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Chart note' })).toBeHidden();
  await expect(focusedKey).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('#chart-detail')).toBeHidden();
});

test('the zoom hint sits above Activity for bars and scatter', async ({ page }) => {
  await openDashboard(page);
  const panel = page.getByRole('region', { name: 'Activity' });
  const hint = page.getByRole('tooltip');
  for (const view of ['Bar', 'Scatter']) {
    await button(page, view).click();
    await panel.locator('[data-zoom-area]').hover({ position: { x: 4, y: 4 } });
    await expect(hint).toHaveText('Drag to zoom in on dates');
    await expect(hint).toBeVisible();
    const [tip, activity] = await Promise.all([hint.boundingBox(), panel.boundingBox()]);
    expect(tip.y + tip.height).toBeLessThan(activity.y);
  }
});

test('drag zooms temporal charts and the scatter axis options can swap places', async ({ page }) => {
  await openDashboard(page);
  const marks = page.locator('.bar-point');
  const plot = page.getByRole('group', { name: 'Activity chart' });
  const brush = async selector => {
    const area = plot.locator(selector);
    await area.scrollIntoViewIfNeeded();
    const box = await area.boundingBox();
    const start = { x: box.x + box.width * .21, y: box.y + 2 };
    const end = { x: box.x + box.width * .59, y: box.y + 2 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await expect(plot.locator('.chart-brush')).toBeVisible();
    await page.mouse.up();
  };
  await expect(marks).toHaveCount(12);
  const panel = page.getByRole('region', { name: 'Activity' });
  const heightBeforeZoom = (await panel.boundingBox()).height;
  const plotBeforeZoom = (await plot.boundingBox()).y - (await panel.boundingBox()).y;
  await brush('.chart-columns');
  await expect(marks).toHaveCount(6);
  const reset = button(page, 'Reset chart zoom');
  await expect(panel.locator('.card-header').getByRole('button', { name: 'Reset chart zoom' })).toBeVisible();
  const zoomedPanel = await panel.boundingBox();
  expect(zoomedPanel.height).toBe(heightBeforeZoom);
  expect((await plot.boundingBox()).y - zoomedPanel.y).toBe(plotBeforeZoom);
  await reset.click();
  await expect(marks).toHaveCount(12);

  await button(page, 'Scatter').click();
  await brush('.scatter-area');
  await expect(reset).toBeVisible();
  await expect(plot.locator('.scatter-area')).toHaveAttribute('data-days', /^3[0-2]$/);
  const axis = page.getByRole('group', { name: 'X-Axis' });
  const transactions = axis.getByRole('button', { name: 'Transactions' });
  const date = axis.getByRole('button', { name: 'Date' });
  const [left, right] = await Promise.all([date.boundingBox(), transactions.boundingBox()]);
  await drag(page, { x: right.x + right.width / 2, y: right.y + right.height / 2 },
    { x: left.x + left.width / 2, y: left.y + left.height / 2 });
  await expect(axis.getByRole('button').first()).toHaveText('Transactions');
  await expect(date).toHaveAttribute('aria-pressed', 'true');
  await transactions.click();
  await expect(plot.locator('.scatter-x-title')).toHaveText('Transactions');
  await expect(plot.locator('.scatter-area')).not.toHaveAttribute('data-zoom-area');
});

test('Transactions page size stays independent of panel height and renders long pages on scroll', { tag: '@ui-regression' }, async ({ page }) => {
  await openDashboard(page);
  const viewport = page.getByRole('region', { name: 'Sales transactions' });
  const rows = viewport.locator('tbody tr[data-sale-index]');
  const filler = viewport.locator('.table-empty-rows');
  const range = page.locator('#page-count');
  const pageSize = page.getByRole('combobox', { name: 'Rows per page' });
  await expect(pageSize).toHaveValue('25');
  await expect(range).toContainText(/^1–25 of /);
  await pageSize.selectOption('7');
  await expect(rows).toHaveCount(7);
  const resize = button(page, 'Resize Transactions');
  for (let step = 0; step < 3; step++) await resize.press('ArrowDown');
  await expect(filler).toHaveAttribute('aria-hidden', 'true');
  await expect(filler).toHaveCSS('background-image', /repeating-linear-gradient/);
  await expect.poll(async () => (await filler.boundingBox())?.height ?? 0).toBeGreaterThan(0);
  await expect.poll(() => viewport.evaluate(node => node.scrollHeight - node.clientHeight)).toBe(0);
  await pageSize.selectOption('50');
  await expect(range).toContainText(/^1–50 of /);
  await expect(rows).toHaveCount(20);
  await expect(viewport).toHaveCSS('scrollbar-width', 'thin');
  await expect(viewport).toHaveCSS('scrollbar-color', /(?:transparent|rgba\(0, 0, 0, 0\))$/);
  await viewport.press('PageDown');
  await expect.poll(() => viewport.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect.poll(async () => (await filler.boundingBox())?.height).toBe(0);
  await viewport.evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 35; });
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(40);
  await viewport.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(rows).toHaveCount(50);
  await button(page, 'Next page').click();
  await expect(range).toContainText(/^51–/);
  await expect(rows).toHaveCount(20);
  await expect.poll(() => viewport.evaluate(node => node.scrollTop)).toBe(0);
  await button(page, 'Resize Transactions').press('ArrowUp');
  await expect(range).toContainText(/^51–/);
  await page.reload();
  await expect(pageSize).toHaveValue('50');
});

test('Transactions sort across filtered pages and expose their order separately from the count', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDashboard(page);
  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  const panel = page.getByRole('region', { name: 'Transactions', exact: true });
  const rows = panel.locator('tbody tr[data-sale-index]');
  await panel.getByRole('combobox', { name: 'Rows per page' }).selectOption('7');
  const dates = 'Date & time';
  const heading = name => panel.getByRole('columnheader', { name, exact: true });
  const sortBy = name => heading(name).getByRole('button', { name, exact: true });
  const currentOrder = label => panel.getByRole('button', { name: 'Sort order: ' + label, exact: true });
  const newest = (a, b) => b.date.localeCompare(a.date);
  const compare = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' }).compare;
  const expectOrder = async expected => {
    await expect.poll(() => rows.evaluateAll(nodes => nodes.map(node => [
      node.querySelector('time').dateTime, node.querySelector('.customer-context').textContent,
    ]))).toEqual(expected.slice(0, 7).map(row => [row.date, row.customer]));
  };

  await expect(currentOrder('Newest first')).toBeVisible();
  await expect(panel.locator('#table-count')).toHaveAttribute('data-tooltip', snapshot.transactions.length + ' transactions');
  await expect(heading(dates)).toHaveAttribute('aria-sort', 'descending');
  await expectOrder(snapshot.transactions.toSorted(newest));
  await currentOrder('Newest first').press('Enter');
  await expect(heading(dates)).toHaveAttribute('aria-sort', 'ascending');
  await expectOrder(snapshot.transactions.toSorted((a, b) => newest(b, a)));

  await panel.getByRole('button', { name: 'Next page', exact: true }).click();
  await sortBy('Amount').click();
  await expect(panel.locator('#page-count')).toContainText(/^1–7 of /);
  await expect(heading('Amount')).toHaveAttribute('aria-sort', 'descending');
  await expect(heading(dates)).not.toHaveAttribute('aria-sort');
  await expectOrder(snapshot.transactions.toSorted((a, b) => usdCents(b) - usdCents(a) || newest(a, b)));
  await sortBy('Amount').press('Space');
  await expect(currentOrder('Lowest amount first')).toBeVisible();
  await expectOrder(snapshot.transactions.toSorted((a, b) => usdCents(a) - usdCents(b) || newest(a, b)));

  for (const [name, field] of [['Client Name', 'customer'], ['Region', 'region'], ['Sales Rep', 'rep']]) {
    await sortBy(name).click();
    await expect(heading(name)).toHaveAttribute('aria-sort', 'ascending');
    await expectOrder(snapshot.transactions.toSorted((a, b) => compare(a[field], b[field]) || newest(a, b)));
    await sortBy(name).press('Enter');
    await expect(heading(name)).toHaveAttribute('aria-sort', 'descending');
    await expect(sortBy(name)).toBeFocused();
    await expectOrder(snapshot.transactions.toSorted((a, b) => compare(b[field], a[field]) || newest(a, b)));
  }

  await button(page, 'Region: All Regions').click();
  await page.getByRole('option', { name: 'Territory · West', exact: true }).click();
  const west = snapshot.transactions.filter(row => row.region === 'West')
    .toSorted((a, b) => compare(b.rep, a.rep) || newest(a, b));
  await expectOrder(west);
  await page.reload();
  await expect(heading('Sales Rep')).toHaveAttribute('aria-sort', 'descending');
  await expectOrder(west);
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
  await button(page, 'Country: All Countries').click();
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
  await expect(button(page, 'Country: All Countries')).toBeVisible();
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
  await expect(button(page, 'Country: All Countries')).toBeVisible();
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

test('clipped chat titles scroll on hover and keyboard focus and keep the delayed tooltip', { tag: '@ui-regression' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const input = await openJulie(page);
  await input.fill('Hi');
  await input.press('Enter');
  await expect(page.locator('.agent-message').last()).not.toHaveAttribute('aria-busy');
  await button(page, 'New chat').click();
  const prompt = 'List me some revenue and deals over the last three months';
  const title = 'Revenue and deals over three months';
  await input.fill(prompt);
  await input.press('Enter');
  await expect(page.locator('.agent-message').last()).not.toHaveAttribute('aria-busy');
  await button(page, 'Expand to full chat').click();
  const item = button(page, title);
  const viewport = item.locator('.chat-history-viewport');
  const label = item.locator('.chat-history-title');
  const offset = () => label.evaluate(node => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41);
  await expect(item).toBeVisible();
  await expect(item).toHaveAttribute('data-tooltip', title);
  const endOffset = await viewport.evaluate(node => node.clientWidth - node.firstElementChild.offsetWidth);
  expect(endOffset).toBeLessThan(0);
  await expect(viewport).toHaveCSS('text-overflow', 'clip');
  await expect(label).not.toHaveCSS('mask-image', 'none');
  const shortTitle = button(page, 'Greeting with Julie');
  await expect(shortTitle).not.toHaveAttribute('data-tooltip', /.+/);
  await expect(shortTitle.locator('.chat-history-title')).toHaveCSS('mask-image', 'none');
  const tooltip = page.locator('#control-tooltip');
  await page.clock.install();
  await shortTitle.hover();
  await page.clock.runFor(900);
  await expect(tooltip).toBeHidden();
  await expect(shortTitle.locator('.chat-history-title')).toHaveCSS('transform', 'none');
  await item.hover();
  await page.clock.runFor(460);
  await expect(tooltip).toBeHidden();
  await page.clock.runFor(360);
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText(title);
  const [hint, row] = await Promise.all([tooltip.boundingBox(), item.boundingBox()]);
  expect(hint.x >= row.x + row.width || hint.x + hint.width <= row.x, JSON.stringify({ hint, row })).toBe(true);
  await expect.poll(offset).toBeCloseTo(endOffset, 0);
  await shortTitle.hover();
  await expect.poll(offset).toBe(0);
  await shortTitle.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(item).toBeFocused();
  await expect.poll(offset).toBeCloseTo(endOffset, 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(offset).toBe(0);
});

for (const width of [1320, 390]) {
  test(`the floating composer keeps a soft backdrop and usable focus at ${width}px`, { tag: '@ui-regression' }, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/chat');
    await button(page, 'Dismiss tour').click();
    const input = page.getByRole('textbox', { name: 'Ask about your sales' });
    const composer = page.locator('.composer');
    await input.fill('Show West deals');
    await expect(input).toBeFocused();
    await expect(composer).toHaveCSS('outline-width', '2px');
    await expect(composer).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const backdrop = await composer.evaluate(node => {
      const style = getComputedStyle(node, '::before');
      return [style.maskImage, style.maskComposite, style.pointerEvents];
    });
    expect(backdrop[0]).toContain('linear-gradient');
    expect(backdrop[1]).toContain('intersect');
    expect(backdrop[2]).toBe('none');
    await page.locator('.topbar').hover();
    await button(page, 'Background effects').click();
    await expect(page.locator('body')).toHaveAttribute('data-atmosphere', 'off');
    await expect(composer).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(input).toHaveText('Show West deals');
  });
}

test('Julie shows revenue and recent deals together at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const input = await openJulie(page);
  await input.fill('Can you list me some revenue and deals?');
  await input.press('Enter');
  const response = page.locator('.agent-message');
  await expect(response.locator('.reply-report')).toContainText('Total revenue');
  await expect(response.getByText(/matching deals/)).toHaveCount(1);
  const rows = response.getByRole('list', { name: 'Most recent deals' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  expect(await rows.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth))).toBe(true);
  await expect(response.getByText('Showing all transactions.')).toHaveCount(0);
  const trace = response.locator('.decision-trace');
  await expect(trace).not.toHaveAttribute('open', '');
  expect((await trace.boundingBox()).y).toBeLessThan((await response.locator('.reply-text').boundingBox()).y);
  const timing = trace.locator('summary');
  await expect(timing).toHaveText(/^Thought for (?:<1|\d+(?:\.\d+)?) (?:ms|s)$/);
  await timing.click();
  await expect(trace).toContainText('across all dates and regions');
  await expect(trace).toContainText('Selected the 3 most recent by transaction date');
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
  await expect(result).toHaveText('Form Closed');
  await expect(result.locator('svg, button')).toHaveCount(0);
  await expect(panel.locator('.reply-text').getByText('I saved the transaction.', { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});

test('inline transaction links keep their own filters after later replies and in a new tab', async ({ page, context }) => {
  const input = await openJulie(page);
  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  const india = snapshot.transactions.filter(row => row.country === 'India');
  const transactionList = () => page.locator('.agent-message').getByRole('link', { name: 'View All', exact: true });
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
  await expect(page.locator('.chat-footer').getByText('View All')).toHaveCount(0);
  await expect(page.locator('.agent-message').last()).toContainText(`${snapshot.transactions.length} matching deals`);
  await expect(page.locator('.agent-message').last()).not.toContainText(/Showing \d+ of/);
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
  await page.getByRole('combobox', { name: 'Rows per page' }).selectOption('7');
  await button(page, 'Next page').click();
  await expect(page.locator('#page-count')).toContainText(`8–${Math.min(14, india.length)} of ${india.length}`);

  const linked = await context.newPage();
  await linked.goto(indiaLink);
  await expect(linked.locator('#active-filters')).toContainText('Country · India');
  await expect(linked.locator('#table-summary')).toHaveText(`${india.length} matching transactions`);
  await linked.close();
});

test('transaction links restore different currencies and amount bounds after reloading a conversation', async ({ page }) => {
  const input = await openJulie(page);
  const replies = page.locator('.agent-message');
  const links = replies.getByRole('link', { name: 'View All', exact: true });
  const snapshot = await page.request.get('/api/snapshot').then(response => response.json());
  const requests = [
    { prompt: 'Deals over $20k', currency: 'USD', bound: 'minCents', cents: 2_000_001,
      matches: row => row.currency === 'USD' && row.amountCents > 2_000_000 },
    { prompt: 'Show me CAD deals under 10k', currency: 'CAD', bound: 'maxCents', cents: 999_999,
      matches: row => row.currency === 'CAD' && row.amountCents < 1_000_000 },
  ];

  for (const [index, request] of requests.entries()) {
    await input.fill(request.prompt);
    await input.press('Enter');
    await expect(links).toHaveCount(index + 1);
  }
  await expect(page.locator('#active-filters')).toContainText('Currency · CAD');
  await page.reload();
  await button(page, 'Open Julie').click();
  await expect(links).toHaveCount(2);

  for (const index of [1, 0, 1]) {
    const { currency, bound, cents, matches } = requests[index];
    const link = links.nth(index);
    const params = new URL(await link.getAttribute('href'), page.url()).searchParams;
    expect(Object.fromEntries(params)).toEqual({ view: 'transactions', currency, [bound]: String(cents) });
    const matching = snapshot.transactions.filter(matches);
    expect(matching.length).toBeGreaterThan(3);
    const reply = replies.nth(index);
    await expect(reply.locator('.reply-deals strong')).toHaveText(matching.slice(0, 3).map(row => row.customer));
    await expect(reply).not.toContainText(/Showing \d+ of/);
    await link.click();
    await expect(page.locator('#active-filters')).toContainText(`Currency · ${currency}`);
    await expect(page.locator('#table-summary')).toHaveText(`${matching.length} matching transactions`);
    await expect(page.locator('#chat-popover')).toBeVisible();
  }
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
  const back = page.getByRole('button', { name: 'Back to Chat', exact: true });
  await expect(back).toBeInViewport();
  await back.click();
  await expect(page.locator('.agent-message').last()).toBeFocused();
  await expect(back).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.locator('.agent-message').last()).toBeFocused();
  await expect(back).toHaveCount(0);
});

test('a narrated sale saves only after review and reaches another tab live', { tag: '@ui-regression' }, async ({ page }) => {
  const input = await openJulie(page);
  const dashboard = await page.context().newPage();
  await dashboard.goto('/');
  await expect(dashboard.locator('#transaction-rows tr').first()).toBeVisible();
  const before = await dashboard.request.get('/api/snapshot').then(response => response.json());

  const catalogResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/trpc/transactions.catalog');
  await input.fill('Riley Tan just struck a deal with us on the east coast. Could you add that in?');
  await input.press('Enter');
  const form = page.getByRole('form', { name: 'New transaction' });
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toHaveValue('Riley Tan');
  await expect(form.locator('select[name=region]')).toHaveValue('East');
  expect((await catalogResponse).ok()).toBe(true);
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
  await expect(page.getByText('Transaction Saved', { exact: true })).toBeVisible();
  await expect(dashboard.locator('#transaction-rows tr').first()).toContainText('Ember Works');
  await expect(dashboard.locator('#transaction-rows tr').first()).toContainText('$12,500.00');
  const after = await dashboard.request.get('/api/snapshot').then(response => response.json());
  expect(after.analytics.count).toBe(before.analytics.count + 1);
});

test('split chat fits alongside Activity and retains the same draft in full chat', { tag: '@ui-regression' }, async ({ page }) => {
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
  const header = page.locator('.assistant-header');
  const history = page.getByRole('complementary', { name: 'Conversation history' });
  await expect(header).toHaveCSS('border-bottom-width', '0px');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(history).toBeVisible();
  await expect(history).toHaveCSS('border-inline-end-width', '0px');
  await expect(history).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const [greeting, composer] = await Promise.all([
    page.locator('#chat-greeting').boundingBox(), page.locator('.composer').boundingBox(),
  ]);
  const body = await page.locator('.chat-body').boundingBox();
  expect(Math.abs(greeting.x - composer.x)).toBeLessThan(1);
  expect(Math.abs((composer.x + composer.width / 2) - (body.x + body.width / 2))).toBeLessThan(1);
  expect(composer.width).toBeGreaterThan(760);
  await input.focus();
  await expect(page.locator('.composer')).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.composer')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.composer')).toHaveCSS('outline-width', '2px');
  await input.press('Enter');
  await expect(page.locator('.agent-message')).toHaveCSS('font-size', '17px');
});

test('dragging Julie by the side-by-side header undocks chat without losing the conversation or draft', async ({ page }) => {
  const input = await openJulie(page);
  await input.fill('Hi');
  await input.press('Enter');
  const reply = page.locator('.agent-message').last();
  await expect(reply).not.toHaveAttribute('aria-busy');
  await input.fill('Show West deals');
  await button(page, 'Show chat beside dashboard').click();

  const split = page.locator('#chat-split');
  const popover = page.locator('#chat-popover');
  const header = split.locator('.assistant-header');
  await expect(header).toHaveCSS('cursor', 'grab');
  const bounds = await header.boundingBox();
  const from = { x: bounds.x + 48, y: bounds.y + 24 };
  await page.mouse.click(from.x, from.y);
  await expect(split).toBeVisible();

  await page.mouse.down();
  await page.mouse.move(from.x - 72, from.y - 28, { steps: 4 });
  await expect(split).toBeHidden();
  await expect(popover).toHaveAttribute('data-moving', '');
  await page.mouse.move(from.x - 290, from.y - 96, { steps: 8 });
  const moved = await popover.boundingBox();
  expect(Math.abs(moved.x - (bounds.x - 290))).toBeLessThan(2);
  expect(Math.abs(moved.y - (bounds.y - 96))).toBeLessThan(2);
  await page.mouse.up();

  await expect(popover).toBeVisible();
  await expect(popover).not.toHaveAttribute('data-moving');
  await expect(input).toHaveText('Show West deals');
  await expect(reply).toContainText('What can I help you with?');
  await expect(button(page, 'Show chat beside dashboard')).toBeVisible();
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
  const summary = page.locator('.decision-trace summary').filter({ hasText: /^Thought for / });
  await expect(summary.locator('..')).not.toHaveAttribute('open', '');
  await summary.click();
  await expect(summary.locator('..')).toContainText('Looked up how this Sphere feature works.');
  await summary.click();
  const from = await sentence.locator('strong').first().boundingBox();
  await drag(page, { x: from.x + 1, y: from.y + from.height / 2 },
    { x: from.x + from.width - 1, y: from.y + from.height / 2 });
  expect(await page.evaluate(() => window.getSelection().toString())).toContain('Simulate sale');
  await expect(page.locator('.context-ghost')).toHaveCount(0);
});

test('Chat controls and deal results drag into the composer without firing their actions', async ({ page }) => {
  await openDashboard(page);
  await page.locator('.topbar').hover();
  await page.getByRole('link', { name: 'Chat', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const formSuggestion = button(page, 'I’d like to log a new transaction.');
  await drag(page, await center(formSuggestion), await center(input));
  await expect(input.locator('.component-chip')).toHaveText('I’d like to log a new transaction.');
  await expect(page.getByRole('form', { name: 'New transaction' })).toHaveCount(0);
  await expect(page.locator('.user-message')).toHaveCount(0);
  await button(page, 'Send message').click();
  await expect(page.locator('.reply-text').last()).toContainText('Save transaction');

  await input.fill('List every single deal');
  await input.press('Enter');
  const deal = page.locator('.reply-deals [data-chat-deal]').first();
  await deal.scrollIntoViewIfNeeded();
  const client = await deal.textContent();
  await drag(page, await center(deal), await center(input));
  await expect(input.locator('.component-chip')).toHaveText(client);
  await page.keyboard.press('End');
  await page.keyboard.type(' Change the amount on this deal to 850');
  await input.press('Enter');
  const plan = page.getByRole('region', { name: 'Transaction edit' });
  await expect(plan).toContainText(client);
  await expect(plan).toContainText('850.00');
  await expect(plan.getByRole('button', { name: 'Apply edit' })).toBeVisible();
});

test('a dashboard component can be dropped directly on the Chat tab', async ({ page }) => {
  await openDashboard(page);
  const start = await center(button(page, 'Simulate sales'));
  const header = page.locator('.topbar');
  const tab = page.getByRole('link', { name: 'Chat', exact: true });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move((await center(header)).x, 32, { steps: 8 });
  await expect(tab).toHaveCSS('pointer-events', 'auto');
  const end = await center(tab);
  await page.mouse.move(end.x, end.y);
  await expect(tab).toHaveClass(/can-drop/);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole('textbox', { name: 'Ask about your sales' }).locator('.component-chip')).toHaveText('Simulate sales');
  await expect(page.locator('.user-message')).toHaveCount(0);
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

test('the composer animates downward and scrolls after reaching its cap', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDashboard(page);
  await page.goto('/chat');
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const composer = page.locator('#chat-page .composer');
  const before = await composer.boundingBox();
  const sizes = await input.evaluate(async element => {
    element.textContent = Array.from({ length: 7 }, (_, i) => `Line ${i + 1}`).join('\n');
    element.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const wrapper = element.parentElement;
    const measured = [];
    for (let frame = 0; frame < 18; frame++) {
      await new Promise(requestAnimationFrame);
      measured.push(wrapper.offsetHeight);
    }
    return measured;
  });
  const grown = await composer.boundingBox();
  expect(new Set(sizes).size).toBeGreaterThan(3);
  expect(grown.y).toBeCloseTo(before.y, 0);
  expect(grown.height).toBeGreaterThan(before.height + 90);

  await input.fill(Array.from({ length: 25 }, (_, i) => `Line ${i + 1}`).join('\n'));
  await expect.poll(() => input.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  await expect.poll(async () => (await composer.boundingBox()).height).toBeGreaterThan(grown.height);
  expect((await composer.boundingBox()).height).toBeLessThan(245);
  await expect(button(page, 'Send message')).toBeEnabled();
});

test('long pasted text becomes a removable attachment and sends without truncation', { tag: '@ui-regression' }, async ({ page }) => {
  const input = await openJulie(page);
  const paste = text => input.evaluate((element, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  const text = 'Quarterly revenue by region.\n'.repeat(650);
  await paste('Summarize this.');
  await paste(text);
  await expect(input.locator('.component-chip')).toHaveText('Pasted text.txt');
  await expect(input).toContainText('Summarize this.');
  await expect(input).not.toContainText('Quarterly revenue');
  await button(page, 'Remove Pasted text.txt').click();
  await expect(input.locator('.component-chip')).toHaveCount(0);
  await paste(text);
  const sent = page.waitForRequest(request => new URL(request.url()).pathname === '/api/chat');
  await button(page, 'Send message').click();
  expect((await sent).postDataJSON()).toMatchObject({
    message: 'Summarize this.', files: [{ name: 'Pasted text.txt', text, pasted: true }],
  });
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

test('the first message moves the composer to the bottom of the chat surface', async ({ page }) => {
  const input = await openJulie(page);
  const composer = page.locator('#assistant .composer');
  const body = page.locator('#assistant .chat-body');
  const distanceFromBottom = () => composer.evaluate(element => {
    const surface = element.closest('.chat-body').getBoundingClientRect();
    return surface.bottom - element.getBoundingClientRect().bottom;
  });
  const emptyGap = await distanceFromBottom();
  await input.fill('Hi');
  await input.press('Enter');
  await expect(page.locator('.user-message')).toHaveText('Hi');
  expect(await composer.evaluate(element => element.getAnimations().length)).toBe(0);
  await expect.poll(distanceFromBottom).toBeLessThan(Math.min(emptyGap, 30));
  await expect(page.getByRole('log').getByText('Hey! What can I help you with?', { exact: true })).toBeVisible();
  await expect.poll(distanceFromBottom).toBeLessThan(30);
  await button(page, 'Show chat beside dashboard').click();
  await expect(body).toBeVisible();
  await expect.poll(distanceFromBottom).toBeLessThan(30);
  await button(page, 'Expand to full chat').click();
  await expect.poll(distanceFromBottom).toBeLessThan(45);
  const viewportBottom = await composer.evaluate(element => window.innerHeight - element.getBoundingClientRect().bottom);
  expect(viewportBottom).toBeLessThan(55);
});

test('the transaction shortcut reveals the form and moves the composer with reduced-motion support', { tag: '@ui-regression' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDashboard(page);
  await page.goto('/chat');
  const shortcut = button(page, 'I’d like to log a new transaction.');
  const composer = page.locator('#chat-page .composer');
  await shortcut.waitFor();
  const originalTop = (await composer.boundingBox()).y;
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches('.composer, [data-transaction-entry]')) animation.pause();
      return animation;
    };
  });

  const form = page.getByRole('form', { name: 'New transaction' });
  await shortcut.click();
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toBeFocused();
  expect((await composer.boundingBox()).y).toBeCloseTo(originalTop, 0);
  const entry = page.locator('[data-transaction-entry]');
  expect(await entry.evaluate(node => node.getAnimations()[0]?.effect.getKeyframes()[0].opacity)).toBe('0');
  await entry.evaluate(node => node.getAnimations()[0].finish());
  await composer.evaluate(node => node.getAnimations()[0].finish());
  await expect.poll(async () => (await composer.boundingBox()).y).toBeGreaterThan(originalTop);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button(page, 'New chat').click();
  await shortcut.click();
  await expect(form.getByRole('textbox', { name: 'Client Name' })).toBeFocused();
  expect(await entry.evaluate(node => node.getAnimations().length)).toBe(0);
  expect(await composer.evaluate(node => node.getAnimations().length)).toBe(0);
});

test('the first send slides the full Chat composer from its starting position', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDashboard(page);
  await page.goto('/chat');
  const input = page.getByRole('textbox', { name: 'Ask about your sales' });
  const composer = page.locator('#chat-page .composer');
  await input.fill('Hi');
  const originalTop = (await composer.boundingBox()).y;
  await composer.evaluate(element => {
    const animate = element.animate;
    element.animate = function (...args) {
      const transition = animate.apply(this, args);
      transition.pause();
      return transition;
    };
  });

  await input.press('Enter');
  await expect(page.locator('.user-message')).toHaveText('Hi');
  expect((await composer.boundingBox()).y).toBeCloseTo(originalTop, 0);
  await composer.evaluate(element => element.getAnimations()[0].finish());
  await expect.poll(async () => (await composer.boundingBox()).y).toBeGreaterThan(originalTop + 100);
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
    const focusRingClearance = await composer.evaluate(element => {
      const style = getComputedStyle(element);
      const focusRingBottom = element.getBoundingClientRect().bottom
        + parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return element.closest('.chat-body').getBoundingClientRect().bottom - focusRingBottom;
    });
    expect(focusRingClearance).toBeGreaterThanOrEqual(11);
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

  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  await input.fill('Hello');
  await input.press('Enter');
  await expect(bubble.last()).toHaveText('Hello');
  await expect(page.locator('.agent-message').last()).not.toHaveAttribute('aria-busy');
  for (const clickCount of [2, 3]) {
    await input.fill('Discard this draft');
    await input.press(`${modifier}+a`);
    await input.press('Backspace');
    await bubble.last().click({ clickCount });
    await page.keyboard.press(`${modifier}+c`);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Hello');
    await input.click();
    await page.keyboard.press(`${modifier}+v`);
    await expect.poll(() => input.evaluate(node => node.innerText)).toBe('Hello');
  }

  await input.fill('');
  await page.evaluate(text => navigator.clipboard.writeText(text), multiline);
  await input.click();
  await page.keyboard.press(`${modifier}+v`);
  await expect.poll(() => input.evaluate(node => node.innerText)).toBe(multiline);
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

test('phone-width metrics stay on one line and Julie’s controls fit', { tag: '@ui-regression' }, async ({ page }) => {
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

test('the floating chat resizes from all sides and corners', async ({ page }) => {
  await openJulie(page);
  const popover = page.locator('#chat-popover');
  const header = popover.locator('.assistant-header');
  const title = await header.getByRole('heading').boundingBox();
  await drag(page, { x: title.x + 16, y: title.y + 12 }, { x: title.x - 180, y: title.y - 100 });
  const directions = {
    n: [0, -18], ne: [18, -18], e: [18, 0], se: [18, 18],
    s: [0, 18], sw: [-18, 18], w: [-18, 0], nw: [-18, -18],
  };
  for (const [edge, [dx, dy]] of Object.entries(directions)) {
    const before = await popover.boundingBox();
    const handle = await popover.locator(`[data-resize-edge="${edge}"]`).boundingBox();
    const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await drag(page, start, { x: start.x + dx, y: start.y + dy });
    const after = await popover.boundingBox();
    expect(after.x).toBeCloseTo(before.x + (edge.includes('w') ? dx : 0));
    expect(after.y).toBeCloseTo(before.y + (edge.includes('n') ? dy : 0));
    expect(after.width).toBeCloseTo(before.width + Math.abs(dx));
    expect(after.height).toBeCloseTo(before.height + Math.abs(dy));
  }
  const handle = button(page, 'Resize chat');
  const before = await popover.boundingBox();
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  expect((await popover.boundingBox()).width).toBeCloseTo(before.width + 24);
  await page.keyboard.press('Enter');
  expect((await popover.boundingBox()).width).toBeCloseTo(424);
});

test('resizing dashboard panels preserves shared columns and the docked chart row', async ({ page }) => {
  await openDashboard(page);
  const activity = page.getByRole('region', { name: 'Activity' });
  const metrics = page.locator('#metrics');
  const table = page.locator('#transactions');
  const tableViewport = table.locator('.table-scroll');
  const near = (value, expected) => expect(Math.abs(value - expected)).toBeLessThan(2);

  const initialChart = await activity.boundingBox();
  const initialMetrics = await metrics.boundingBox();
  const grip = button(page, 'Resize regional metrics');
  const handle = await grip.boundingBox();
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await drag(page, start, { ...start, y: start.y + 60 });
  near((await metrics.boundingBox()).height, initialMetrics.height + 60);
  near((await activity.boundingBox()).y, initialChart.y + 60);

  const columns = button(page, 'Resize Activity from the right');
  const fullWidth = (await table.boundingBox()).width;
  await columns.press('ArrowLeft');
  near((await activity.boundingBox()).width, initialChart.width - 24);
  near((await metrics.boundingBox()).width, (await activity.boundingBox()).width);
  near((await table.boundingBox()).width, fullWidth);
  await columns.press('Enter');
  near((await activity.boundingBox()).width, initialChart.width);

  const tableHeight = (await tableViewport.boundingBox()).height;
  await button(page, 'Resize Transactions').press('ArrowDown');
  await button(page, 'Resize Transactions').press('ArrowDown');
  await button(page, 'Resize Transactions').press('ArrowDown');
  near((await tableViewport.boundingBox()).height, tableHeight + 72);
  await expect(table.locator('tbody tr[data-sale-index]')).toHaveCount(20);

  await button(page, 'Open Julie').click();
  await button(page, 'Show chat beside dashboard').click();
  const dock = page.locator('#chat-split');
  const priorHeight = (await dock.boundingBox()).height;
  await button(page, 'Resize docked chat').press('ArrowDown');
  const [chartBounds, chatBounds, tableBounds] = await Promise.all([activity.boundingBox(), dock.boundingBox(), table.boundingBox()]);
  near(chatBounds.height, priorHeight + 24);
  near(chartBounds.height, chatBounds.height);
  near(chartBounds.y, chatBounds.y);
  near(chartBounds.x, tableBounds.x);
  near(chatBounds.x + chatBounds.width, tableBounds.x + tableBounds.width);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dock).toBeHidden();
  await columns.press('ArrowLeft');
  near((await metrics.boundingBox()).width, (await activity.boundingBox()).width);
  near((await activity.boundingBox()).width, (await table.boundingBox()).width);
});

test('either side of the dashboard divider and both outer edges reflow the same grid', async ({ page }) => {
  await openDashboard(page);
  const chart = page.getByRole('region', { name: 'Activity' });
  const metrics = page.locator('#metrics');
  const table = page.locator('#transactions');
  const globe = page.locator('#globe-stage');
  const right = box => box.x + box.width;
  const near = (value, expected) => expect(Math.abs(value - expected)).toBeLessThan(2);

  async function dragSide(name, dx) {
    const edge = button(page, name);
    await edge.scrollIntoViewIfNeeded();
    await expect(edge).toHaveCSS('cursor', 'ew-resize');
    await expect(edge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const { x, y, width, height } = await edge.boundingBox();
    const start = { x: x + width / 2, y: y + Math.min(30, height / 2) };
    await drag(page, start, { x: start.x + dx, y: start.y });
  }

  const initial = await table.boundingBox();
  const chartStart = await chart.boundingBox();
  await dragSide('Resize regional metrics from the right', -44);
  near((await chart.boundingBox()).width, chartStart.width - 44);
  near((await metrics.boundingBox()).width, (await chart.boundingBox()).width);
  near(right(await table.boundingBox()), right(initial));
  await dragSide('Resize globe area from the left', 44);
  near((await chart.boundingBox()).width, chartStart.width);
  near(right(await globe.boundingBox()), right(initial));

  await dragSide('Resize Activity from the left', 36);
  near((await table.boundingBox()).x, initial.x + 36);
  near((await metrics.boundingBox()).x, (await table.boundingBox()).x);
  near(right(await table.boundingBox()), right(initial));
  await dragSide('Resize Transactions from the right', -38);
  near(right(await table.boundingBox()), right(initial) - 38);
  near(right(await globe.boundingBox()), right(await table.boundingBox()));
  near((await chart.boundingBox()).x, initial.x + 36);

  await page.reload();
  await expect(table.locator('tbody tr').first()).toBeVisible();
  near((await table.boundingBox()).x, initial.x + 36);
  near(right(await table.boundingBox()), right(initial) - 38);
});

test('the top edge of Transactions trades height with Activity while the bottom stays put', async ({ page }) => {
  await openDashboard(page);
  const activity = page.getByRole('region', { name: 'Activity' });
  const transactions = page.locator('#transactions');
  const edge = button(page, 'Resize Transactions from the top');
  await edge.scrollIntoViewIfNeeded();
  const before = await transactions.boundingBox();
  const chartBefore = await activity.boundingBox();
  const { x, y, width, height } = await edge.boundingBox();
  const start = { x: x + width / 2, y: y + height / 2 };
  await drag(page, start, { ...start, y: start.y - 42 });
  const after = await transactions.boundingBox();
  const chartAfter = await activity.boundingBox();
  expect(Math.abs(after.y - before.y + 42)).toBeLessThan(2);
  expect(Math.abs(after.height - before.height - 42)).toBeLessThan(2);
  expect(Math.abs(chartAfter.height - chartBefore.height + 42)).toBeLessThan(2);
  expect(Math.abs(after.y + after.height - before.y - before.height)).toBeLessThan(2);
});

test('invisible corner drags resize both axes and preserve the shared edges', async ({ page }) => {
  await openDashboard(page);
  const chart = page.getByRole('region', { name: 'Activity' });
  const metrics = page.locator('#metrics');
  const table = page.locator('#transactions');
  const near = (value, expected) => expect(Math.abs(value - expected)).toBeLessThan(2);

  async function dragCorner(panel, name, dx, dy) {
    const grip = panel.locator(`[data-panel-edge="${name}"]`);
    await grip.scrollIntoViewIfNeeded();
    await expect(grip).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const { x, y, width, height } = await grip.boundingBox();
    const start = { x: x + width / 2, y: y + height / 2 };
    await drag(page, start, { x: start.x + dx, y: start.y + dy });
  }

  const startChart = await chart.boundingBox();
  await dragCorner(chart, 'bottom-right', -32, 41);
  const resized = await chart.boundingBox();
  near(resized.width, startChart.width - 32);
  near(resized.height, startChart.height + 41);
  near((await metrics.boundingBox()).width, resized.width);

  const tableStart = await table.boundingBox();
  await dragCorner(table, 'top-left', 24, -33);
  const tableEnd = await table.boundingBox();
  near(tableEnd.x, tableStart.x + 24);
  near(tableEnd.height, tableStart.height + 33);
  near(tableEnd.y + tableEnd.height, tableStart.y + tableStart.height);
  near((await chart.boundingBox()).x, tableEnd.x);
  near((await metrics.boundingBox()).x, tableEnd.x);

  await button(page, 'Open Julie').click();
  await button(page, 'Show chat beside dashboard').click();
  const dock = page.locator('#chat-split');
  const dockStart = await dock.boundingBox();
  await dragCorner(dock, 'bottom-left', -26, 30);
  const dockEnd = await dock.boundingBox();
  near(dockEnd.width, dockStart.width + 26);
  near(dockEnd.height, dockStart.height + 30);
  near((await chart.boundingBox()).height, dockEnd.height);
});

test('dragging a panel previews its row before drop and saves the dropped order', async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 1280 });
  await openDashboard(page);
  const metrics = page.locator('#metrics');
  const chart = page.getByRole('region', { name: 'Activity' });
  const table = page.locator('#transactions');
  const heading = page.getByRole('heading', { name: 'Transactions', exact: true });
  await expect(button(page, 'Edit layout')).toHaveCount(0);
  await expect(button(page, 'Reset order')).toBeHidden();

  async function previewMove() {
    const [source, destination] = await Promise.all([heading.boundingBox(), metrics.boundingBox()]);
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(destination.x + 55, destination.y + 30, { steps: 8 });
    await expect(table).toHaveAttribute('data-panel-preview', '');
    expect((await table.boundingBox()).y).toBeLessThan((await metrics.boundingBox()).y);
  }

  await previewMove();
  await expect(page.locator('[data-layout-row]').first()).toHaveAttribute('data-layout-row', 'metrics');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(table).not.toHaveAttribute('data-panel-preview');
  expect((await table.boundingBox()).y).toBeGreaterThan((await chart.boundingBox()).y);
  await expect(button(page, 'Reset order')).toBeHidden();

  await previewMove();
  await page.mouse.up();
  await expect(table).not.toHaveAttribute('data-panel-preview');
  await expect(page.locator('[data-layout-row]').first()).toHaveAttribute('data-layout-row', 'transactions');
  await expect(button(page, 'Reset order')).toBeVisible();
  await page.getByRole('heading', { name: 'Activity', exact: true }).press('Alt+ArrowUp');
  expect((await chart.boundingBox()).y).toBeLessThan((await metrics.boundingBox()).y);
  expect((await table.boundingBox()).y).toBeLessThan((await chart.boundingBox()).y);

  await page.reload();
  await expect(table.locator('tbody tr').first()).toBeVisible();
  expect((await table.boundingBox()).y).toBeLessThan((await chart.boundingBox()).y);
  await button(page, 'Open Julie').click();
  await button(page, 'Show chat beside dashboard').click();
  expect(Math.abs((await page.locator('#chat-split').boundingBox()).y - (await chart.boundingBox()).y)).toBeLessThan(2);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#chat-split')).toBeHidden();
  expect((await chart.boundingBox()).y).toBeLessThan((await metrics.boundingBox()).y);
  expect((await table.boundingBox()).y).toBeLessThan((await chart.boundingBox()).y);
  await button(page, 'Reset order').click();
  expect((await metrics.boundingBox()).y).toBeLessThan((await chart.boundingBox()).y);
  expect((await chart.boundingBox()).y).toBeLessThan((await table.boundingBox()).y);
});

test('carrying a previewed panel into Julie attaches it and restores the dashboard order', async ({ page }) => {
  const input = await openJulie(page);
  const chart = page.getByRole('region', { name: 'Activity' });
  const metrics = page.locator('#metrics');
  const heading = page.getByRole('heading', { name: 'Activity', exact: true });
  const [source, row, composer] = await Promise.all([
    heading.boundingBox(), metrics.boundingBox(), input.boundingBox(),
  ]);

  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 50, row.y + 24, { steps: 7 });
  await expect(chart).toHaveAttribute('data-panel-preview', '');
  expect((await chart.boundingBox()).y).toBeLessThan((await metrics.boundingBox()).y);

  await page.mouse.move(composer.x + 45, composer.y + composer.height / 2, { steps: 12 });
  await expect(chart).not.toHaveAttribute('data-panel-preview');
  expect((await chart.boundingBox()).y).toBeGreaterThan((await metrics.boundingBox()).y);
  await page.mouse.up();
  await expect(input.locator('.component-chip')).toHaveText('Activity');
  await expect(button(page, 'Reset order')).toBeHidden();
  await expect(page.locator('[data-layout-row]').first()).toHaveAttribute('data-layout-row', 'metrics');
});

test('metric tiles preview across rows and keep one order across regions and reloads', async ({ page }) => {
  await openDashboard(page);
  const active = page.locator('#metrics .region-slide:not([inert])');
  const revenue = active.locator('[data-report=revenue]');
  const repeat = active.locator('[data-report=repeat]');
  const [source, destination] = await Promise.all([revenue.boundingBox(), repeat.boundingBox()]);
  const from = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const to = { x: destination.x + destination.width / 2, y: destination.y + destination.height / 2 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(revenue).toHaveAttribute('data-item-preview', '');
  await expect(active.locator('.metric').first()).toHaveAttribute('data-report', 'revenue');
  const preview = await revenue.boundingBox();
  expect(Math.abs(preview.x - destination.x)).toBeLessThan(2);
  expect(Math.abs(preview.y - destination.y)).toBeLessThan(2);
  await page.mouse.up();
  await expect(revenue).not.toHaveAttribute('data-item-preview');
  await expect(active.locator('.metric').last()).toHaveAttribute('data-report', 'revenue');
  await expect(page.locator('#chat-popover')).toBeHidden();

  await button(page, 'Europe').click();
  await expect(active.locator('.metric').last()).toHaveAttribute('data-report', 'revenue');
  await active.locator('[data-report=revenue]').press('Alt+ArrowUp');
  await expect(active.locator('.metric').nth(2)).toHaveAttribute('data-report', 'revenue');
  await page.reload();
  await expect(active.locator('.metric').nth(2)).toHaveAttribute('data-report', 'revenue');
});

test('reordering region buttons keeps the active region and updates carousel navigation', async ({ page }) => {
  await openDashboard(page);
  const tabs = page.locator('#region-tabs');
  const europe = tabs.getByRole('button', { name: 'Europe', exact: true });
  const all = tabs.getByRole('button', { name: 'All regions', exact: true });
  const active = page.locator('#metrics .region-slide:not([inert])');
  await europe.click();
  const [source, destination] = await Promise.all([europe.boundingBox(), all.boundingBox()]);
  const from = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const to = { x: destination.x + destination.width / 2, y: destination.y + destination.height / 2 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(europe).toHaveAttribute('data-item-preview', '');
  expect(Math.abs((await europe.boundingBox()).x - destination.x)).toBeLessThan(2);
  await page.mouse.up();
  await expect(tabs.locator('button').first()).toHaveAttribute('aria-label', 'Europe');
  await expect(europe).toHaveAttribute('aria-pressed', 'true');
  await expect(active).toHaveAttribute('aria-label', 'Europe');
  await expect(button(page, 'Previous region')).toBeDisabled();
  await button(page, 'Next region').click();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(active).toHaveAttribute('aria-label', 'All regions');
  await page.locator('#metrics').evaluate(rail => { rail.scrollLeft = 0; });
  await expect(europe).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(tabs.locator('button').first()).toHaveAttribute('aria-label', 'Europe');
});

test('items keep their order when a previewed drag ends in Julie', async ({ page }) => {
  const input = await openJulie(page);
  const active = page.locator('#metrics .region-slide:not([inert])');
  const tabs = page.locator('#region-tabs');
  const items = [
    [active.locator('[data-report=revenue]'), active.locator('[data-report=repeat]'), /revenue/i],
    [tabs.getByRole('button', { name: 'Europe', exact: true }), tabs.getByRole('button', { name: 'All regions', exact: true }), 'Europe'],
  ];

  for (const [source, target, chip] of items) {
    const [origin, destination, composer] = await Promise.all([
      source.boundingBox(), target.boundingBox(), input.boundingBox(),
    ]);
    await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
    await page.mouse.down();
    await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 7 });
    await expect(source).toHaveAttribute('data-item-preview', '');
    await page.mouse.move(composer.x + 50, composer.y + composer.height / 2, { steps: 10 });
    await expect(source).not.toHaveAttribute('data-item-preview');
    await page.mouse.up();
    await expect(input.locator('.component-chip').filter({ hasText: chip })).toBeVisible();
  }

  await expect(active.locator('.metric').first()).toHaveAttribute('data-report', 'revenue');
  await expect(tabs.locator('button').first()).toHaveAttribute('aria-label', 'All regions');
});

test('Activity filters reorder with a preview and remain searchable and selectable', async ({ page }) => {
  await openDashboard(page);
  const chart = page.getByRole('region', { name: 'Activity' });
  const fields = chart.locator('.chart-controls .chart-field:visible');
  const country = fields.filter({ has: page.locator('#chart-country') });
  const metric = fields.filter({ has: page.locator('#chart-metric') });
  const countryLabel = country.locator('label');
  const hit = page.getByRole('combobox', { name: 'Search Country' });
  const point = async locator => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  await countryLabel.click();
  await expect(hit).toBeFocused();
  await hit.pressSequentially('canad');
  await page.getByRole('option', { name: 'Canada', exact: true }).click();
  await expect(button(page, 'Country: Canada')).toBeVisible();
  await expect(page.locator('#active-filters')).toContainText('Country · Canada');

  const source = await point(button(page, 'Country: Canada'));
  const destination = await point(metric);
  await page.mouse.move(source.x, source.y);
  await page.mouse.down();
  await page.mouse.move(destination.x, destination.y, { steps: 8 });
  await expect(country).toHaveAttribute('data-item-preview', '');
  await expect(fields.first().locator('select')).toHaveAttribute('id', 'chart-metric');
  expect(Math.abs((await country.boundingBox()).x - (await metric.boundingBox()).x)).toBeGreaterThan(10);
  await page.mouse.up();
  await expect(fields.first().locator('select')).toHaveAttribute('id', 'chart-country');
  await expect(button(page, 'Country: Canada')).toBeVisible();
  await expect(page.locator('#chat-popover')).toBeHidden();

  await button(page, 'Country: Canada').click();
  await hit.pressSequentially('japan');
  await hit.press('Enter');
  await expect(button(page, 'Country: Japan')).toBeVisible();
  await expect(page.locator('#active-filters')).toContainText('Country · Japan');
  const scope = page.locator('#metrics .region-slide:not([inert]) .region-scope');
  await expect(scope.locator('.region-scope-place')).toHaveText('Japan');
  const timeScope = scope.getByRole('img', { name: 'All time', exact: true });
  const currencyScope = scope.getByRole('img', { name: 'USD equivalent', exact: true });
  await expect(timeScope).toBeVisible();
  await expect(currencyScope).toBeVisible();
  const tooltip = page.locator('#control-tooltip');
  await timeScope.focus();
  await expect(tooltip).toHaveText('All time');
  await currencyScope.hover();
  await expect(tooltip).toHaveText('USD equivalent');

  await button(page, 'Scatter').click();
  await expect(fields.nth(3).locator('select')).toHaveAttribute('id', 'scatter-client');
  await page.reload();
  await expect(fields.first().locator('select')).toHaveAttribute('id', 'chart-country');
  await expect(button(page, 'Scatter')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Bar').click();
  await expect(fields.nth(3).locator('select')).toHaveAttribute('id', 'chart-group');
});

test('graph type buttons preview their order, keep the selection, and still attach to Julie', async ({ page }) => {
  const input = await openJulie(page);
  const views = page.getByRole('group', { name: 'Chart type' });
  const line = views.getByRole('button', { name: 'Line', exact: true });
  const pie = views.getByRole('button', { name: 'Pie', exact: true });
  const bar = views.getByRole('button', { name: 'Bar', exact: true });

  await button(page, 'Metric: Revenue').click();
  await page.getByRole('option', { name: 'Average Deal', exact: true }).click();
  await expect(pie).toBeDisabled();
  const [origin, target] = await Promise.all([pie.boundingBox(), bar.boundingBox()]);
  await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 7 });
  await expect(pie).toHaveAttribute('data-item-preview', '');
  await expect(views.locator('button').first()).toHaveText('Bar');
  await page.mouse.up();
  await expect(views.locator('button').first()).toHaveText('Pie');
  await expect(bar).toHaveAttribute('aria-pressed', 'true');

  await line.click();
  await expect(line).toHaveAttribute('aria-pressed', 'true');
  for (const [source, label] of [[line, 'Chart type · Line'], [button(page, 'Currency: USD'), 'Currency · USD']]) {
    const [start, composer] = await Promise.all([source.boundingBox(), input.boundingBox()]);
    await drag(page, { x: start.x + start.width / 2, y: start.y + start.height / 2 },
      { x: composer.x + 55, y: composer.y + composer.height / 2 });
    await expect(input.locator('.component-chip').filter({ hasText: label })).toBeVisible();
  }
  await expect(line).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(views.locator('button').first()).toHaveText('Pie');
});
