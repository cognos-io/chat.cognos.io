import { expect, test } from '@playwright/test';

for (const base of ['/', '/de/', '/fr/', '/es/', '/pt/', '/it/']) {
  test(
    'find model policies, the operator and alternatives from ' + base,
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(base);
      for (const slug of [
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
