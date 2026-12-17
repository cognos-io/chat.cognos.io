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
            region: 'eu',
            processors: [
              { policy: 'requesty', name: 'Requesty' },
              { policy: 'vertex', name: 'Google Vertex AI' },
            ],
            verification: v,
          },
          {
            name: 'B',
            provider: 'Requesty',
            host: 'Google Vertex AI',
            region: 'eu',
            processors: [
              { policy: 'requesty', name: 'Requesty' },
              { policy: 'vertex', name: 'Google Vertex AI' },
            ],
            verification: { ...v, expires_at: now },
          },
        ],
      },
    }),
  );
  await page.goto('/trust');
  const panel = page.locator('[data-checks]');
  await expect(panel).toContainText('Provider policy confirmed');
  for (const s of ['Off', 'Zero days', 'Excluded'])
    await expect(panel).toContainText(s);
  await panel.locator('select').selectOption('1');
  await expect(panel).toContainText('Unconfirmed');
  await expect(panel).not.toContainText('Zero days');
  await expect(panel).toContainText('Zero retention unconfirmed');
  await page.route(url, (r) => r.abort());
  await page.reload();
  await expect(panel).toContainText('Current checks are unavailable');
  await expect(panel.getByRole('button')).toHaveCount(0);
});

test('the processor chain follows the service, even when a different company made the model', async ({
  page,
}) => {
  const direct = { name: 'Infomaniak', policy: 'infomaniak' };
  const gateway = { name: 'Requesty', policy: 'requesty' };
  const host = { name: 'Google Vertex AI', policy: 'vertex' };
  const expiry = new Date(Date.now() + 600000).toISOString();
  const reviewed = new Date().toISOString();
  await page.route('**/api/v1/public/models?view=trust', (r) =>
    r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        models: [
          { name: 'Mistral Small', provider: direct.name, processors: [direct] },
          {
            name: 'Example',
            provider: gateway.name,
            host: host.name,
            processors: [
              gateway,
              { ...host, reviewed_at: reviewed, expires_at: expiry },
            ],
            verification: {},
          },
        ],
      },
    }),
  );
  await page.goto('/trust');
  const panel = page.locator('[data-checks]');
  await expect(panel.locator('a[href="#requesty"]')).toBeVisible();
  await expect(panel.locator('a[href="#vertex"]')).toBeVisible();
  await expect(panel).toContainText('Contractual zero retention');
  await expect(panel).toContainText('Unconfirmed');
  await expect(panel).toContainText('Reviewed');
  await panel.locator('select').selectOption({ index: 0 });
  await expect(panel.locator('a[href="#infomaniak"]')).toBeVisible();
  await expect(panel.locator('a[href="#requesty"]')).toHaveCount(0);
  await expect(panel).not.toContainText('Requesty content logging');
  await expect(panel.locator('a[href="#mistral"]')).toHaveCount(0);
  for (const id of [
    'mistral',
    'requesty',
    'infomaniak',
    'bedrock',
    'vertex',
    'azure',
    'nebius',
    'inceptron',
  ]) {
    await expect(page.locator('#' + id + ' a[href^="https://"]').first()).toBeVisible();
  }
});

test('statement reflects the selected route, expires and stays free of private fields', async ({
  page,
}) => {
  await page.clock.install();
  const now = await page.evaluate(() => Date.now());
  const reviewed_at = new Date(now - 1000).toISOString();
  const expires_at = new Date(now + 60000).toISOString();
  const processors = [
    {
      name: 'Infomaniak',
      policy: 'infomaniak',
      reviewed_at,
      expires_at,
      reference: 'PRIVATE',
    },
  ];
  await page.route('**/api/v1/public/models?view=trust', (r) =>
    r.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        models: [
          {
            name: 'A <script>test</script>',
            provider: 'Infomaniak',
            region: 'switzerland',
            processors,
          },
          {
            name: 'B',
            provider: 'Infomaniak',
            region: 'switzerland',
            processors: [{ policy: 'infomaniak', name: 'Infomaniak' }],
          },
        ],
      },
    }),
  );
  await page.goto('/trust');
  const panel = page.locator('[data-checks]');
  await expect(panel).toContainText('Contractually protected');
  const result = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download processing statement' }).click();
  let text = '';
  for await (const part of await (await result).createReadStream()) text += part;
  expect(text).toContain('Contractually protected');
  expect(text).toContain('Climacrux GmbH');
  expect(text).toContain('welcome.infomaniak.com');
  expect(text).not.toMatch(/PRIVATE|<script>/);
  await page.clock.fastForward(61000);
  await expect(panel).toContainText('Zero retention unconfirmed');
  await panel.locator('select').selectOption('1');
  await expect(panel).not.toContainText('Contractually protected');
});
