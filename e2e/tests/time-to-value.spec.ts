import { expect, test } from '@playwright/test';

import { markUserVerifiedByEmail } from './api-helpers';
import { makeTestAccount } from './fixtures';
import * as registration from './helpers';
import { composer } from './persona-helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('draft during email confirmation, send deliberately, then start the next chat in one tap', async ({
  page,
}) => {
  const account = makeTestAccount();
  await registration.gotoRegister(page);
  await registration.fillRegisterForm(page, account);
  await registration.submitRegister(page);
  await registration.expectAccountKeyDialogForNewUser(page);
  await registration.copyAccountKey(page);
  await registration.acknowledgeAccountKey(page);
  await registration.createEncryptedBackup(page);
  const resend = page.getByRole('button', { name: 'Resend email' });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const box = composer(page);
  await expect(resend).toBeVisible();
  await expect(box).toBeEditable();
  const draft = 'Write a thank-you note to the volunteers.';
  let attempts = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/(completions|complete)$/.test(new URL(request.url()).pathname)
    ) {
      attempts++;
    }
  });
  await box.fill(draft);
  await expect(send).toBeDisabled();
  await box.press('ControlOrMeta+Enter');
  await expect(box).toHaveValue(draft);
  const confirmation = await page.context().newPage();
  await confirmation.route('**/confirm-verification', (route) =>
    route.fulfill({ status: 204 }),
  );
  await confirmation.goto('/auth/verify-email?token=test');
  await expect(confirmation.getByText(/return to the tab/i)).toBeVisible();
  await expect(
    confirmation.getByRole('link', { name: 'Open Cognos here' }),
  ).toHaveAttribute('href', '/');
  await confirmation.close();
  await markUserVerifiedByEmail(account.email);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(resend).toBeHidden();
  await expect(send).toBeEnabled();
  await expect(box).toHaveValue(draft);
  await expect(page.getByText('Mocked assistant reply')).toHaveCount(0);
  expect(attempts).toBe(0);
  await send.tap();
  await expect(page.getByText('Mocked assistant reply')).toBeVisible();
  // The title can also trigger a completion after the deliberate send.
  expect(attempts).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'New chat', exact: true }).tap();
  await expect(
    page.getByRole('heading', { name: 'New chat', exact: true }).first(),
  ).toBeVisible();
  await expect(box).toHaveValue('');
});

test('confirmation on another device still offers sign-in', async ({ page }) => {
  await page.route('**/confirm-verification', (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto('/auth/verify-email?token=test');
  await expect(page.getByRole('link', { name: 'Continue to log in' })).toHaveAttribute(
    'href',
    '/auth/login',
  );
});

test('finish setup on a short phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await registration.gotoRegister(page);
  await registration.fillRegisterForm(page, makeTestAccount());
  await registration.submitRegister(page);
  await registration.expectAccountKeyDialogForNewUser(page);
  await registration.copyAccountKey(page);
  await registration.acknowledgeAccountKey(page);
  const finish = page.getByRole('button', { name: /finish setup/i });
  await finish.scrollIntoViewIfNeeded();
  await expect(finish).toBeInViewport({ ratio: 1, timeout: 2500 });
  await finish.tap();
  await expect(finish).toBeHidden();
  await expect(composer(page)).toBeInViewport();
});
