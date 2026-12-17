import { expect, test } from '@playwright/test';

import { composer, provisionUnlockedAccount } from './persona-helpers';

for (const width of [390, 1280]) {
  test(
    'review and narrow a follow-up, then inspect both sides at ' + width,
    async ({ page }) => {
      page.setDefaultTimeout(5000);
      page.setDefaultNavigationTimeout(20000);
      await page.setViewportSize({ width, height: 844 });
      // Pin the gateway path even when a direct Swiss model sorts first.
      await page.route('**/api/v1/models', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.models = body.models.filter(
          (m: { id: string }) => m.id === 'gemini-3-5-flash',
        );
        await route.fulfill({ response, json: body });
      });
      await provisionUnlockedAccount(page);
      const box = composer(page),
        review = page.getByRole('button', { name: 'Review', exact: true });
      const modal = page.getByRole('dialog', { name: 'Review before sending' });
      const calls: {
        messages: { content: string }[];
        context_summary?: string;
        attachment_contexts?: unknown[];
      }[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST' && r.url().endsWith('/complete'))
          calls.push(r.postDataJSON());
      });
      await box.fill(
        'Ask lea@example.com to call +44 7700 900123 about the £420 invoice.',
      );
      await expect(review).toBeEnabled({ timeout: 15000 });
      const hidden = page.getByRole('button', { name: /Hiding 2 details/ });
      await expect(hidden).toBeVisible();
      await expect(page.getByRole('button', { name: 'Change suggestion' })).toHaveCount(
        0,
        { timeout: 1200 },
      );
      const highlights = page.getByRole('button', { name: 'Hide redaction highlight' });
      await expect(highlights).toHaveCount(0);
      await hidden.press('Enter');
      await highlights.press('Enter');
      await page
        .getByRole('button', { name: 'Show what will be redacted' })
        .press('Enter');
      await hidden.click();
      await expect(highlights).toHaveCount(0);
      if (width === 390) {
        await expect(page.getByRole('button', { name: 'Message options' })).toHaveText(
          'Gemini 3.5 Flash · EU',
        );
      }
      await review.click();
      await expect(modal).toBeVisible();
      await expect(modal.getByText('Zero retention unconfirmed')).toBeVisible();
      await modal.getByText('Zero retention unconfirmed').click();
      await expect(modal.locator('a[href$="/trust#requesty"]')).toBeVisible();
      await expect(modal.locator('a[href$="/trust#vertex"]')).toBeVisible();
      await expect(modal).toContainText('Contractual zero retention');
      const file = page.waitForEvent('download');
      await modal
        .getByRole('button', { name: 'Download processing statement' })
        .click();
      const content = await (await file).createReadStream();
      let html = '';
      for await (const part of content) html += part;
      expect(html).toContain('Zero retention unconfirmed');
      expect(html).toContain('Google Vertex AI');
      expect(html).toContain('https://www.requesty.ai/terms');
      expect(html).not.toMatch(/lea@example|PII_EMAIL|420 invoice/);
      await modal.getByText('Zero retention unconfirmed').click();
      await expect(modal).not.toContainText('lea@example.com');
      await modal.getByLabel('Review every message').check();
      const first = await modal.getByTestId('draft-text').textContent();
      expect(calls).toHaveLength(0);
      const approve = modal.getByRole('button', { name: 'Send', exact: true });
      await approve.click();
      await expect(
        page.getByText('Mocked assistant reply', { exact: true }).first(),
      ).toBeVisible();
      expect(calls[0].messages.at(-1)?.content).toBe(first);
      await box.fill('When can we arrange a meeting?');
      await page.getByRole('button', { name: 'Review', exact: true }).click();
      await expect(modal).toContainText('£420');
      await expect(modal).toContainText('Mocked assistant reply');
      await expect(modal).not.toContainText('lea@example.com');
      await modal.getByRole('button', { name: /Hide £420/ }).click();
      await expect(modal.getByTestId('review-turns')).not.toContainText('£420');
      await modal.getByRole('button', { name: 'Just this draft' }).click();
      await expect(modal).not.toContainText('Mocked assistant reply');
      expect(calls).toHaveLength(1);
      await approve.click();
      await expect(page.locator('cog-assistant-message')).toHaveCount(2);
      expect(calls[1].messages.map((m) => m.content)).toEqual([
        'When can we arrange a meeting?',
      ]);
      expect(calls[1].context_summary).toBeFalsy();
      expect(calls[1].attachment_contexts ?? []).toHaveLength(0);
      await expect(
        page.getByText('Mocked assistant reply', { exact: true }),
      ).toHaveCount(2);
      await page.reload({ waitUntil: 'domcontentloaded' });
      const openInfo = async (role: 'user' | 'assistant', index: number) => {
        const turn = page.locator('cog-' + role + '-message').nth(index);
        if (width === 390) {
          await turn
            .getByRole('button', {
              name: role === 'user' ? 'Message actions' : 'Reply actions',
            })
            .click();
        } else {
          await turn.hover();
        }
        await page
          .getByRole('button', {
            name: role === 'user' ? 'Sent message info' : 'Reply info',
          })
          .nth(width === 390 ? 0 : index)
          .click();
      };
      await openInfo('user', 0);
      const dialog = page.getByRole('dialog', { name: 'Sent message info' });
      await expect(dialog).toContainText('Zero retention unconfirmed');
      await dialog.locator('app-provider-checks summary').click();
      await expect(dialog).toContainText('At the time of this message');
      await expect(dialog.locator('a[href$="/trust#vertex"]')).toHaveCount(1);
      await expect(dialog).toContainText('£420');
      await expect(dialog).toContainText('[[PII_EMAIL_');
      await expect(dialog).not.toContainText('lea@example.com');
      await page.keyboard.press('Escape');
      await openInfo('user', 1);
      await expect(dialog).toContainText('No earlier messages');
      await expect(dialog).toContainText('When can we arrange a meeting?');
      await expect(dialog).not.toContainText('£420');
      await page.keyboard.press('Escape');
      await openInfo('assistant', 1);
      await expect(page.getByRole('dialog', { name: 'Reply info' })).toContainText(
        'Mocked assistant reply',
      );
      await page.keyboard.press('Escape');
      await box.fill('Keep this draft');
      await page.getByRole('button', { name: 'Review', exact: true }).click();
      await expect(modal).toBeVisible();
      await modal.getByLabel('Review every message').uncheck();
      await modal.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(box).toHaveValue('Keep this draft');
      expect(calls).toHaveLength(2);
    },
  );
}

test('reviewing a regeneration or edit waits for approval and preserves a cancelled edit', async ({
  page,
}) => {
  await provisionUnlockedAccount(page);
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(20000);
  const box = composer(page),
    modal = page.getByRole('dialog', { name: 'Review before sending' });
  const approve = modal.getByRole('button', { name: 'Send', exact: true });
  await box.fill('Check a draft.');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await modal.getByLabel('Review every message').check();
  await approve.click();
  await expect(page.getByText('Mocked assistant reply', { exact: true })).toBeVisible();
  await page.locator('cog-assistant-message').hover();
  await page.getByRole('button', { name: 'Regenerate response' }).click();
  await expect(modal.getByTestId('draft-text')).toHaveText('Check a draft.');
  await expect(modal).not.toContainText('Mocked assistant reply');
  await page.keyboard.press('Escape');
  await page.locator('cog-user-message').hover();
  await page.getByRole('button', { name: 'Edit message' }).click();
  const edit = page.getByRole('textbox', { name: 'Edit message' });
  await edit.fill('Email lea@example.com');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(modal.getByTestId('draft-text')).toContainText('[[PII_EMAIL_');
  await page.keyboard.press('Escape');
  await expect(edit).toHaveValue('Email lea@example.com');
  await save.click();
  await approve.click();
  await expect(page.getByText('Mocked assistant reply', { exact: true })).toBeVisible();
  await page.locator('cog-user-message').first().hover();
  await page.getByRole('button', { name: 'Sent message info' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Sent message info' })).toContainText(
    '[[PII_EMAIL_',
  );
});

test('switching to a checked text model preserves the draft and requires approval', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/models', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const target = body.models.find(
      (m: {
        is_eligible: boolean;
        name: string;
        verification?: object;
        supports_text_completion: boolean;
      }) =>
        m.is_eligible &&
        m.verification &&
        m.supports_text_completion &&
        !m.name.includes('Gemini'),
    );
    const now = new Date().toISOString();
    body.models = [
      body.models.find((m: { id: string }) => m.id === 'gemini-3-5-flash'),
      target,
    ];
    // Match the catalogue projection for a checked Requesty route.
    target.no_retention = true;
    target.verification = {
      status: 'checked',
      training: 'no',
      retention: 'no',
      logging: 'no',
      checked_at: now,
      reviewed_at: now,
      expires_at: new Date(Date.now() + 600000).toISOString(),
    };
    await route.fulfill({ response, json: body });
  });
  await provisionUnlockedAccount(page);
  await composer(page).fill('Draft a short note for lea@example.com');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Review before sending' });
  await expect(
    modal.getByText('Checks incomplete. Remove confidential details.'),
  ).toBeVisible({ timeout: 3000 });
  await modal.getByRole('combobox').selectOption({ index: 1 });
  await expect(modal).toContainText('Draft a short note');
  await expect(modal).not.toContainText('lea@example.com');
  await modal.getByText('Provider policy confirmed').click();
  await expect(modal).toContainText('Zero days');
  await expect(modal.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
});

test('hide a visible price from the composer before opening Review', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await provisionUnlockedAccount(page);
  const box = composer(page);
  await box.fill('Write to lea@example.com about £420.');
  const hide = page.getByRole('button', { name: 'Hide £420', exact: true });
  await expect(hide).toBeInViewport({ ratio: 1, timeout: 2000 });
  await hide.press('Enter');
  await expect(hide).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hiding 2 details' })).toBeVisible();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  const draft = page.getByTestId('draft-text');
  await expect(draft).toContainText('PII_CUSTOM_');
  await expect(draft).not.toContainText('£420');
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue(/£420/);
  await box.fill('What is 15 % of this total?');
  await expect(page.getByRole('button', { name: 'Hide 15 %' })).toBeVisible();
  await box.fill('What is the total?');
  await expect(page.getByRole('button', { name: 'Hide 15 %' })).toHaveCount(0);
});

test('required review replaces Send and Enter opens review without dispatch', async ({
  page,
}) => {
  await provisionUnlockedAccount(page);
  const box = composer(page);
  await box.fill('Synthetic draft');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Review before sending' });
  await modal.getByLabel('Review every message').check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  await box.press('Enter');
  await expect(modal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue('Synthetic draft');
});
