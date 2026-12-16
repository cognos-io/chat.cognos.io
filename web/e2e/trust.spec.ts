import { expect, test } from '@playwright/test';

for (const base of ['/', '/de/', '/fr/', '/es/', '/pt/', '/it/']) {
  test(
    'find model policies, the operator and alternatives from ' + base,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(base);
      for (const slug of [
        'trust',
        'data-processing',
        'impressum',
        'encrypted-ai-chat',
        'multiple-ai-models',
        'compare/chatgpt',
        'compare/claude',
        'compare/gemini',
      ]) {
        const link = page.locator('footer a[href="' + base + slug + '"]').first();
        await expect(link).toBeVisible({ timeout: 1600 });
        await link.click();
        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
          'href',
          'https://cognos.io' + base + slug,
        );
        await expect(page.locator('link[hreflang]')).toHaveCount(7);
        if (slug === 'impressum')
          await expect(page.locator('main')).toContainText('CHE-372.115.477');
        if (slug === 'data-processing')
          for (const service of [
            'Requesty',
            'Azure',
            'Bedrock',
            'Vertex',
            'Infomaniak',
            'Nebius',
            'Inceptron',
          ])
            await expect(page.locator('main')).toContainText(service);
        await page.setViewportSize({ width: 320, height: 720 });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        ).toBe(true);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(base);
      }
    },
  );
}

test('trust distinguishes a checked text route, an unknown route and network failure', async ({
  page,
}) => {
  const now = new Date().toISOString();
  const v = {
    status: 'checked',
    logging: 'no',
    retention: 'no',
    training: 'no',
    checked_at: now,
    reviewed_at: now,
    expires_at: new Date(Date.now() + 600000).toISOString(),
  };
  const url = '**/api/v1/public/models?view=trust';
  await page.route(url, (r) =>
    r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        models: [
          {
            name: 'A',
            provider: 'Requesty',
            host: 'Google Vertex AI',
            verification: v,
          },
          {
            name: 'B',
            provider: 'Requesty',
            host: 'Google Vertex AI',
            verification: { ...v, expires_at: now },
          },
        ],
      },
    }),
  );
  await page.goto('/trust');
  const panel = page.locator('[data-checks]');
  for (const s of ['Off', 'Zero days', 'Excluded'])
    await expect(panel).toContainText(s);
  await panel.locator('select').selectOption('1');
  await expect(panel).toContainText('Unconfirmed');
  await expect(panel).not.toContainText('Zero days');
  await page.route(url, (r) => r.abort());
  await page.reload();
  await expect(panel).toContainText('Current checks are unavailable');
});
