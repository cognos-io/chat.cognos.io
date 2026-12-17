import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

import {
  apiLogin,
  composer,
  createOrgProjectViaApi,
  provisionUnlockedAccount,
  upsertOrgBilling,
  userPublicKeyB64,
} from './persona-helpers';

test('publish rules locally and review protected Project text on a phone', async ({
  page,
}) => {
  test.setTimeout(180000);
  const { account } = await provisionUnlockedAccount(page);
  const { api, userId } = await apiLogin(account);
  try {
    const org = await (
      await api.post('/api/v1/orgs', { data: { name: 'Synthetic workshop' } })
    ).json();
    await upsertOrgBilling(org.id, { planType: 'business', seats: 1 });
    const project = await createOrgProjectViaApi(
      api,
      org.id,
      await userPublicKeyB64(userId),
      'Workshop',
    );
    await page.goto('/account/team');
    await page.getByRole('button', { name: 'Policies', exact: true }).click();
    await expect(page.getByLabel('Only approved routes')).not.toBeChecked();
    await page.getByLabel('Exact phrases, one per line').fill('Fictional Orchard');
    await page.getByLabel(/Prefix and digit count/).fill('WO- 6');
    await page
      .getByLabel('Local test only')
      .fill('Fictional Orchard WO-123456 PreviewSentinel');
    await expect(page.locator('app-org-policies output')).toHaveText(
      '[…] […] PreviewSentinel',
    );
    await expect(page.getByRole('button', { name: 'Save policies' })).toBeEnabled();
    const patch = page.waitForRequest(
      (r) => r.url().endsWith('/policies') && r.method() === 'PATCH',
    );
    await page.getByRole('button', { name: 'Save policies' }).click();
    expect((await patch).postData()).not.toMatch(/Orchard|WO-|PreviewSentinel/);
    await expect(page.getByText('Policies updated')).toBeVisible();
    await page.goto('/account/projects/' + project);
    await page.getByRole('button', { name: 'New chat' }).click();
    await expect(page).toHaveURL(/\/c\/[^/]+$/);
    await page.setViewportSize({ width: 320, height: 720 });
    const calls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/complete') && r.method() === 'POST')
        calls.push(r.postData() ?? '');
    });
    await composer(page).fill('[echo] Ask Fictional Orchard about WO-987654.');
    await expect(
      page.getByRole('button', { name: 'Review', exact: true }),
    ).toBeEnabled();
    await expect(page.getByText(/Required by your organisation/)).toBeVisible();
    await page.getByRole('button', { name: 'Attach file', exact: true }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Upload file', exact: true }).click();
    // The second reference appears only in file context, after the draft pass.
    await (
      await chooser
    ).setFiles({
      name: 'order.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('Compare WO-123001 with WO-987654.'),
    });
    await expect(page.getByTestId('attachment-chip')).toContainText('Text checked');
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    const modal = page.getByRole('dialog', { name: 'Review before sending' });
    await expect(modal.getByTestId('draft-text')).toContainText('[[PII_');
    await expect(modal.getByTestId('file-text')).toContainText('[[PII_');
    await expect(modal.getByTestId('file-text')).not.toContainText('WO-');
    await expect(modal.getByLabel('Review every message')).toBeDisabled();
    expect(calls).toHaveLength(0);
    await modal.getByRole('button', { name: 'Send', exact: true }).click();
    const restored = page.getByText('WO-123001', { exact: true }).first();
    await expect(restored).toBeVisible();
    expect(calls).toHaveLength(2);
    expect(calls.join('')).not.toMatch(/Orchard|987654|123001/);
    const sent = JSON.parse(calls[1]);
    const token = sent.messages
      .at(-1)
      .content.match(/\[\[PII_[^\]]+\]\]/g)
      .at(-1);
    expect(sent.attachment_contexts[0].text_context).toContain(token);
    await page.reload();
    await expect(restored).toBeVisible();
    await expect(page.locator('body')).not.toContainText('[[PII_CUSTOM_');
  } finally {
    await api.dispose();
  }
});

test('policy editor works by keyboard on desktop and phone in every language', async ({
  page,
}, info) => {
  test.setTimeout(300000);
  const { account } = await provisionUnlockedAccount(page);
  const { api } = await apiLogin(account);
  try {
    expect(
      (await api.post('/api/v1/orgs', { data: { name: 'Sample workshop' } })).ok(),
    ).toBe(true);
    for (const [code, name] of Object.entries({
      en: 'English',
      de: 'Deutsch',
      fr: 'Français',
      es: 'Español',
      pt: 'Português',
      it: 'Italiano',
    })) {
      await page.setViewportSize({ width: 1280, height: 900 });
      if (code !== 'en') {
        await page.goto('/account');
        const switcher = page.locator('app-language-switcher');
        await switcher.getByRole('button').first().click();
        const response = page.waitForResponse(
          (r) =>
            r.request().method() === 'PATCH' && r.url().includes('/collections/users/'),
        );
        await switcher.getByText(name, { exact: true }).first().click();
        expect((await (await response).json()).preferred_language).toBe(code);
        await expect(page.locator('html')).toHaveAttribute('lang', code);
        await page.locator('a[href="/account/team"]:visible').first().click();
      } else await page.goto('/account/team');
      await expect(page.locator('html')).toHaveAttribute('lang', code);
      const strings = JSON.parse(
        readFileSync('../frontend/src/assets/i18n/' + code + '.json', 'utf8'),
      );
      await page
        .getByRole('button', { name: strings.team.tabs.policies, exact: true })
        .click();
      const panel = page.locator('app-org-policies');
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
        const review = panel.getByLabel(strings.business.review);
        await review.focus();
        await review.press('Space');
        await expect(review).toBeChecked({ checked: width === 1280 });
        await expect(panel.getByLabel(strings.business.phrase)).toBeVisible();
        await expect(panel).not.toContainText('business.');
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await page.screenshot({ path: info.outputPath(code + '-' + width + '.png') });
      }
    }
  } finally {
    await api.dispose();
  }
});

test('an already open Project stops before transferring a draft after publication', async ({
  page,
}) => {
  test.setTimeout(180000);
  const { account } = await provisionUnlockedAccount(page);
  const { api, userId } = await apiLogin(account);
  try {
    const org = await (
      await api.post('/api/v1/orgs', { data: { name: 'Synthetic policy refresh' } })
    ).json();
    await upsertOrgBilling(org.id, { planType: 'business', seats: 1 });
    const project = await createOrgProjectViaApi(
      api,
      org.id,
      await userPublicKeyB64(userId),
      'Workshop',
    );
    await page.goto('/account/projects/' + project);
    await page.getByRole('button', { name: 'New chat' }).click();
    await expect(page).toHaveURL(/\/c\/[^/]+$/);
    const draft = 'Synthetic order 871943';
    await composer(page).fill(draft);
    expect(
      (
        await api.patch('/api/v1/orgs/' + org.id + '/policies', {
          data: { policy_revision: 0, policy_review: true },
        })
      ).status(),
    ).toBe(200);
    let transfers = 0;
    page.on('request', (r) => {
      if (r.postData()?.includes(draft)) transfers++;
    });
    await expect(page.getByText(/Reload to check for policy changes/)).toHaveCount(0);
    const check = page.waitForRequest(
      (r) => r.method() === 'GET' && r.url().endsWith('/orgs/' + org.id),
    );
    await composer(page).press('Enter');
    await check;
    await expect(page.getByText(/Reload to check for policy changes/)).toBeVisible();
    await expect(composer(page)).toHaveValue(draft);
    expect(transfers).toBe(0);
  } finally {
    await api.dispose();
  }
});
