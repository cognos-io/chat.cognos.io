import { expect, test } from '@playwright/test';

import {
  apiLogin,
  provisionUnlockedAccount,
  upsertOrgBilling,
} from './persona-helpers';

test('SME Owner previews recipients and opens the Organisation Projects without creating an invitation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { account } = await provisionUnlockedAccount(page);
  const owner = await apiLogin(account);
  const name = 'Astra Design';
  const inviteEmail = 'designer@example.test';
  try {
    const res = await owner.api.post('/api/v1/orgs', { data: { name } });
    expect(res.ok()).toBe(true);
    const { id } = await res.json();
    await upsertOrgBilling(id);
    await page.goto('/account/team');
    await page.getByRole('button', { name: 'Invites', exact: true }).click();
    await expect(page.getByRole('link', { name: /Open Projects for/ })).toHaveAttribute(
      'href',
      '/account/projects',
    );
    await expect(page.getByText(/Joining gives no access/)).toBeVisible();
    const create = page.getByRole('button', {
      name: 'Create invite',
      exact: true,
    });
    await expect(create).toBeDisabled();
    await page.getByRole('button', { name: 'Create invite link' }).click();
    await expect(page.getByText(/Anyone with the link can use it once/)).toBeVisible();
    await expect(create).toBeEnabled();
    await page.getByRole('button', { name: 'Invite by email' }).click();
    const address = page.getByLabel('Email address', { exact: true });
    await address.fill('invalid');
    await address.press('Tab');
    await expect(page.getByText('Enter a valid email address.')).toBeVisible();
    await expect(create).toBeDisabled();
    await address.fill(inviteEmail + ', other@example.test ');
    await expect(address).toHaveValue('');
    await expect(
      page.getByRole('button', { name: 'Remove other@example.test' }),
    ).toBeVisible();
    // Resizing the window must not discard the addresses already entered.
    for (const width of [1100, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator('cog-mobile-shell')).toHaveCount(width === 390 ? 1 : 0);
      await expect(
        page.getByRole('button', { name: 'Remove other@example.test' }),
      ).toBeVisible();
    }
    await create.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: test.info().outputPath('invite-preview.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Remove other@example.test' }).click();
    await expect(
      page.getByRole('button', { name: 'Remove ' + inviteEmail }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Remove ' + inviteEmail }).click();
    await expect(create).toBeDisabled();
    await address.pressSequentially(inviteEmail + ' ');
    await expect(
      page.getByRole('button', { name: 'Remove ' + inviteEmail }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Open Projects for ' + name }).click();
    await expect(page.getByTestId('projects-create-billing-hint')).toContainText(name);
    const pending = await owner.api.get(`/api/v1/orgs/${id}/invites`);
    expect(pending.ok()).toBe(true);
    expect(await pending.json()).toEqual([]);
  } finally {
    await owner.api.dispose();
  }
});
