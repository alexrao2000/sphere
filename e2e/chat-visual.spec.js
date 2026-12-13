import { expect, test } from '@playwright/test';

test('Julie shows a grounded line chart, a ranking chart, and a process diagram in chat', { tag: '@ui-regression' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto('/chat');
  await page.getByRole('button', { name: 'Dismiss tour', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  const ask = async text => {
    await composer.fill(text);
    await composer.press('Enter');
  };

  await ask('Plot weekly revenue as a line chart.');
  const growth = page.getByRole('figure', { name: 'Revenue by Week' });
  await expect(growth.locator('polyline')).toBeVisible();
  await expect(growth).toContainText('USD equivalent');
  await growth.getByText('Chart Values', { exact: true }).click();
  const value = await growth.locator('dd').first().innerText();
  expect(value).toMatch(/^\$[\d,.]+$/);
  const plot = await growth.boundingBox();
  expect(plot.width).toBeLessThan(390);

  await ask('Top 4 regions by revenue');
  const ranking = page.getByRole('figure', { name: 'Revenue by Region' });
  await expect(ranking.locator('[style*="--bar-width"]')).toHaveCount(4);
  await expect(ranking).toContainText(/West/);

  await ask('How does transaction approval work?');
  const transcript = page.getByRole('log', { name: 'Assistant conversation' });
  await expect(transcript.getByText('Julie asks for approval before applying a proposed change.', { exact: true })).toBeVisible();
  await ask('Could you draw a diagram?');
  const diagram = page.getByRole('figure', { name: 'Transaction Approval' });
  await expect(diagram.getByRole('listitem')).toHaveCount(3);
  await expect(diagram.getByRole('listitem').first()).toHaveText('Review the proposed change.');
  await expect(diagram.locator('.reply-diagram-arrow')).toHaveCount(2);
  await expect(diagram.locator('.reply-diagram-row > :nth-child(2)')).toHaveCount(0);
  await page.reload();
  await expect(diagram.getByRole('listitem')).toHaveCount(3);
  await expect(growth.locator('polyline')).toBeVisible();
  await expect(ranking).toContainText(/West/);

  await ask('I need to record a new transaction.');
  const form = page.getByRole('button', { name: 'Save transaction', exact: true });
  await expect(form).toBeVisible();
  await ask('Diagram how transaction approval works.');
  await expect(page.getByRole('figure', { name: 'Transaction Approval' })).toHaveCount(2);
  await expect(form).toBeVisible();
});

test('Julie uses the subject supplied after a diagram clarification', { tag: '@ui-regression' }, async ({ page }) => {
  await page.goto('/chat');
  await page.getByRole('button', { name: 'Dismiss tour', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('Could you draw a diagram?');
  await composer.press('Enter');
  const transcript = page.getByRole('log', { name: 'Assistant conversation' });
  await expect(transcript.getByText('What would you like the diagram to show?', { exact: true })).toBeVisible();
  await composer.fill('Transaction approval.');
  await composer.press('Enter');
  await expect(transcript.getByRole('figure', { name: 'Transaction Approval' }).getByRole('listitem')).toHaveCount(3);
});

test('Julie draws decision branches only where the outcomes diverge', { tag: '@ui-regression' }, async ({ page }) => {
  await page.goto('/chat');
  await page.getByRole('button', { name: 'Dismiss tour', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Ask about your sales' });
  await composer.fill('Draw a diagram of how approving or declining a proposed edit changes the outcome.');
  await composer.press('Enter');
  const diagram = page.getByRole('figure', { name: 'Transaction Edit Decisions' });
  const nodes = diagram.getByRole('listitem');
  await expect(nodes).toHaveCount(4);
  await expect(nodes.nth(0)).toHaveAttribute('aria-description', 'Connects to Approve, Decline.');
  await expect(nodes.nth(1)).toHaveAttribute('aria-description', 'Connects to Undo the Edit.');
  await expect(nodes.nth(2)).not.toHaveAttribute('aria-description');
  await expect(diagram.locator('.reply-diagram-connectors path')).toHaveCount(3);
  for (const width of [1320, 390]) {
    await page.setViewportSize({ width, height: 850 });
    const [approve, decline] = await Promise.all([nodes.nth(1).boundingBox(), nodes.nth(2).boundingBox()]);
    expect(approve.y).toBeCloseTo(decline.y);
    expect(approve.x + approve.width).toBeLessThan(decline.x);
    expect(decline.x + decline.width).toBeLessThan(width);
  }
  await page.reload();
  await expect(nodes).toHaveCount(4);
});
