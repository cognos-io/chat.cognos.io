import { expect, test } from '@playwright/test';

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
    await composer(page).fill('Ask Fictional Orchard about WO-987654.');
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    const modal = page.getByRole('dialog', { name: 'Review before sending' });
    await expect(modal.getByTestId('draft-text')).toContainText('[[PII_');
    await expect(modal.getByLabel('Review every message')).toBeDisabled();
    await modal.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(
      page.getByText('Mocked assistant reply', { exact: true }),
    ).toBeVisible();
    expect(calls).toHaveLength(2);
    expect(calls.join('')).not.toMatch(/Orchard|987654/);
  } finally {
    await api.dispose();
  }
});
