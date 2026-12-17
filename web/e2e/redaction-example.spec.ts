import { expect, test } from '@playwright/test';

test('compare a saved chat and the live question with redaction on and off', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('AI for work');
  const demo = page.getByRole('group', { name: 'A pricing decision' });
  await expect(demo).toContainText('20.4 months');
  await demo.getByRole('button', { name: 'The AI’s view' }).press('Enter');
  await expect(demo).toContainText('PII_EMAIL_');
  await expect(demo).not.toContainText('lea@example.com');
  await expect(demo).toContainText('15%');
  await demo.getByRole('checkbox').uncheck();
  await expect(demo).toContainText('lea@example.com');
  await expect(demo).toContainText('Encryption for saved chats stays on');
  await demo.getByRole('button', { name: 'Your saved chat' }).click();
  await expect(demo).toContainText('Saved encrypted');
  await expect(demo).toContainText('even with redaction off');
});

for (const path of ['/', '/de/', '/fr/', '/es/', '/it/', '/pt/']) {
  test('the example fits a small phone at ' + path, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(path);
    const example = page
      .getByRole('group')
      .filter({ has: page.getByRole('button', { pressed: true }) })
      .first();
    await expect(example).toBeVisible();
    // The fourth action only exists while the AI view is selected.
    // Exercise both states before moving to another view.
    const extra = example.getByRole('button').nth(3);
    await extra.click();
    await expect(example).toContainText('PII_CUSTOM_');
    expect(await example.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await extra.click();
    for (const button of (await example.getByRole('button').all()).slice(0, 3)) {
      await button.click();
      const rect = await button.boundingBox();
      expect(rect!.x).toBeGreaterThanOrEqual(0);
      expect(rect!.x + rect!.width).toBeLessThanOrEqual(320);
      expect(await example.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      );
    }
  });
}

test('mobile navigation closes on Escape and anchor selection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const menu = page.getByRole('button', { name: 'Toggle navigation' });
  await menu.click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await page.getByRole('link', { name: 'How it works' }).first().click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(/#how$/);
});

test('a static exchange shows consistent identifiers and restores both messages locally', async ({
  page,
}) => {
  await page.goto('/');
  const chat = page.getByRole('group', { name: 'Example conversation' });
  await expect(chat).toBeVisible({ timeout: 2500 });
  await expect(chat.getByText('lea@example.com', { exact: true })).toHaveCount(2);
  await chat.getByRole('button', { name: 'Show identifiers' }).press('Enter');
  for (const type of ['EMAIL', 'PHONE']) {
    const codes = await chat
      .getByText(new RegExp('PII_' + type + '_'))
      .allTextContents();
    expect(codes).toHaveLength(2);
    expect(codes[0]).toEqual(codes[1]);
  }
  await expect(chat).not.toContainText('lea@example.com');
  await expect(chat).not.toContainText('900123');
  await expect(chat).toContainText('£420');
  await chat.getByRole('button', { name: 'Restore details' }).click();
  await expect(chat.getByText('lea@example.com', { exact: true })).toHaveCount(2);
});

test('signup stays in the header and hero, leaving the steps to explain privacy', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 880 });
  await page.goto('/');
  const nav = page
    .getByRole('navigation')
    .getByRole('link', { name: 'Get started', exact: true });
  await expect(nav).toHaveAttribute('href', /\/auth\/register\?ref=navbar$/);
  await expect
    .soft(nav)
    .toHaveCSS('background-color', 'rgb(255, 207, 21)', { timeout: 1000 });
  await expect
    .soft(page.locator('header').getByRole('link', { name: 'Create an account' }))
    .toHaveAttribute('href', /\/auth\/register\?ref=hero$/, { timeout: 1000 });
  await expect
    .soft(page.locator('#how').getByRole('link'))
    .toHaveCount(0, { timeout: 1000 });
  await expect(page.locator('[data-exchange]')).toContainText(
    /while preparing your reply.*Saved chats are encrypted/,
    { timeout: 1000 },
  );
});
