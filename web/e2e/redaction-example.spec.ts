import { expect, test } from '@playwright/test';

test('compare a fictional draft with the AI view without leaving the homepage', async ({
  page,
}) => {
  await page.goto('/');
  const email = page.getByRole('button', { name: /^Email address/ });
  const phone = page.getByRole('button', { name: /^Phone number/ });
  const provider = page.getByRole('button', { name: 'What the AI sees' });
  await expect(provider).toHaveAttribute('aria-pressed', 'true', { timeout: 2200 });
  await expect(email).toHaveAccessibleName(/PII_EMAIL_A8F2KD/);
  await email.press('Enter');
  await expect(email).toHaveAttribute('aria-pressed', 'true');
  await expect(phone).toHaveAttribute('aria-pressed', 'false');
  await expect(provider).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Your draft' }).click();
  await expect(phone).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.locator('header').getByText('lea@example.com', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Another example' }).click();
  await expect(provider).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/permit A-17/).first()).toBeVisible();
  await expect(email).toHaveAccessibleName(/PII_EMAIL_P5N7BX/);
  await expect(page.getByRole('button', { name: /^Email address/ })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.getByRole('link', { name: 'How it works' }).first().click();
  await expect(page).toHaveURL(/#how$/);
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
    for (const button of await example.getByRole('button').all()) {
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
    .soft(page.locator('header').getByRole('link', { name: 'Create your account' }))
    .toHaveAttribute('href', /\/auth\/register\?ref=hero$/, { timeout: 1000 });
  await expect
    .soft(page.locator('#how').getByRole('link'))
    .toHaveCount(0, { timeout: 1000 });
  await expect(page.locator('[data-exchange]')).toContainText(
    /while preparing your reply.*Saved chats are encrypted/,
    { timeout: 1000 },
  );
});
