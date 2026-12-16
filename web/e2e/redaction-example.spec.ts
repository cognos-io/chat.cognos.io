import { expect, test } from '@playwright/test';

test('compare a fictional draft with the AI view without leaving the homepage', async ({
  page,
}) => {
  await page.goto('/');
  const email = page.getByRole('button', { name: 'Email address', exact: true });
  const phone = page.getByRole('button', { name: 'Phone number', exact: true });
  const provider = page.getByRole('button', { name: 'What the AI sees' });
  await expect(provider).toHaveAttribute('aria-pressed', 'true', { timeout: 2200 });
  await email.press('Enter');
  await expect(email).toHaveAttribute('aria-pressed', 'true');
  await expect(phone).toHaveAttribute('aria-pressed', 'false');
  await expect(provider).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Your draft' }).click();
  await expect(phone).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('lea@example.com', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Another example' }).click();
  await expect(provider).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/permit A-17/).first()).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Email address', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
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
