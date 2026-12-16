import { expect, test } from '@playwright/test';

for (const lang of ['de', 'fr', 'es', 'pt', 'it']) {
  test(
    lang + ' privacy notice identifies the AI translation and links to English',
    async ({ page }) => {
      await page.goto('/' + lang + '/privacy');
      const notice = page
        .getByRole('note')
        .filter({ has: page.locator('a[href="/privacy"]') });
      await expect(notice).toBeVisible();
      await expect(page.locator('#section-17 h2')).not.toContainText(
        'International transfers',
      );
      await expect(page.locator('#section-17')).toContainText('Falkenstein');
      const md = await page.request.get('/' + lang + '/privacy.md');
      expect(await md.text()).toContain(
        (await notice.getByRole('link').innerText()) + '](https://cognos.io/privacy)',
      );
      await notice.getByRole('link').click();
      await expect(page.locator('#section-17 h2')).toContainText(
        'International transfers',
      );
    },
  );
}
