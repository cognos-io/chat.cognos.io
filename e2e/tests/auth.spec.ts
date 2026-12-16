import { expect, test } from '@playwright/test';

import { makeTestAccount } from './fixtures';
import {
  acknowledgeAccountKey,
  captureGeneratedAccountKey,
  copyAccountKey,
  createEncryptedBackup,
  expectAccountKeyDialogForNewUser,
  expectLockedDialog,
  expectUnlockDialog,
  fillLoginForm,
  fillRegisterForm,
  gotoLogin,
  gotoRegister,
  lockFromDrawer,
  logout,
  openMobileDrawer,
  submitLogin,
  submitRegister,
  unlockAccount,
} from './helpers';

test.describe('auth + account key flow', () => {
  test('login page links to register and forgot-password', async ({ page }) => {
    await gotoLogin(page);

    const registerLink = page.getByRole('link', { name: /register/i });
    await expect(registerLink).toBeVisible();
    await registerLink.click();
    await expect(page).toHaveURL(/\/auth\/register/);

    await page.getByRole('link', { name: /log in/i }).click();
    await expect(page).toHaveURL(/\/auth\/login/);

    await expect(
      page.getByRole('link', { name: /forgot your password\?/i }),
    ).toBeVisible();
  });

  test('register form needs only a single password (no confirmation field)', async ({
    page,
  }) => {
    await gotoRegister(page);

    await expect(
      page.getByText(/Your Account Key opens your encrypted chats on a new device/),
    ).toBeVisible();
    await expect(page.getByLabel('Confirm password')).toHaveCount(0);

    await page.getByLabel('Email').fill('single-pw@cognos-e2e.test');
    await page.getByLabel('Password', { exact: true }).fill('a-strong-password');

    await expect(page.getByRole('button', { name: /create account/i })).toBeEnabled();
  });

  test('registration explains a server failure and succeeds when retried', async ({
    page,
  }) => {
    const account = makeTestAccount();
    const registrationUrl = '**/api/collections/users/records';
    await page.route(registrationUrl, async (route) => {
      await route.fulfill({ status: 503, json: { message: 'Unavailable' } });
    });

    await gotoRegister(page);
    await fillRegisterForm(page, account);
    // The mocked 503 means no user record exists yet, so skip the
    // mark-verified step (it polls for the record and would time out).
    await submitRegister(page);
    await expect(page.getByRole('alert')).toContainText(
      "We couldn't create your account right now",
    );

    await page.unroute(registrationUrl);
    await submitRegister(page, account);
    await expectAccountKeyDialogForNewUser(page);
  });

  test('password recovery explains a failure and confirms a successful retry', async ({
    page,
  }) => {
    const resetUrl = '**/api/collections/users/request-password-reset';
    await page.route(resetUrl, async (route) => {
      await route.fulfill({ status: 429, json: { message: 'Too many requests' } });
    });

    await gotoLogin(page);
    await page.getByRole('link', { name: /forgot your password/i }).click();
    await expect(page).toHaveURL(/\/auth\/forgot-password/);
    await expect(
      page.getByRole('heading', { name: /reset your password/i }),
    ).toBeVisible();
    await page.getByLabel('Email').fill('person@example.com');
    const sendResetLink = page.getByRole('button', { name: /send reset link/i });
    await expect(sendResetLink).toBeEnabled();
    await sendResetLink.click();
    await expect(page.getByRole('alert')).toContainText('Too many reset requests');

    await page.unroute(resetUrl);
    await page.route(resetUrl, async (route) => {
      await route.fulfill({ status: 204 });
    });
    await expect(sendResetLink).toBeEnabled();
    await sendResetLink.click();
    await expect(
      page.getByText(/if an account exists for person@example.com/i),
    ).toBeVisible();
  });

  test('register → copy Account Key → acknowledge → logout → login → unlock', async ({
    page,
  }) => {
    const account = makeTestAccount();

    await gotoRegister(page);
    await fillRegisterForm(page, account);
    await submitRegister(page, account);

    await expectAccountKeyDialogForNewUser(page);

    const accountKey = await captureGeneratedAccountKey(page);
    await copyAccountKey(page);
    await acknowledgeAccountKey(page);
    await createEncryptedBackup(page);

    await logout(page);

    await gotoLogin(page);
    await fillLoginForm(page, account);
    await submitLogin(page);

    await expectUnlockDialog(page);
    await unlockAccount(page, accountKey);
    await page.goto('/account/security');
    await expect(page.getByText(/check your password manager/i)).toBeVisible();
    await expect(page.getByText(/Download a fresh copy/i)).toHaveCount(0);
  });

  test('change the password in account settings, then sign in with the new one', async ({
    page,
  }) => {
    const account = makeTestAccount();
    const newPassword = `${account.password}-rotated`;

    await gotoRegister(page);
    await fillRegisterForm(page, account);
    await submitRegister(page, account);

    await expectAccountKeyDialogForNewUser(page);
    const accountKey = await captureGeneratedAccountKey(page);
    await acknowledgeAccountKey(page);
    await createEncryptedBackup(page);

    // Change the password from Security & keys (relocated off the Account
    // home in b7d99232 — the password card no longer lives at /account).
    await page.goto('/account/security');
    await page.getByLabel('Current password').fill(account.password);
    await page.getByLabel('New password').fill(newPassword);
    await page.getByRole('button', { name: /change password/i }).click();
    await expect(page.getByText(/password changed/i)).toBeVisible();

    // The new password works on a fresh sign-in (if the change had silently
    // no-op'd, logging in with the new password would fail and never reach the
    // unlock dialog). Data is untouched, so the same Account Key unlocks.
    await logout(page);
    await gotoLogin(page);
    await fillLoginForm(page, { ...account, password: newPassword });
    await submitLogin(page);

    await expectUnlockDialog(page);
    await unlockAccount(page, accountKey);
  });

  test('lock shows a toast and requires unlock again without logging out', async ({
    page,
  }) => {
    const account = makeTestAccount();

    await gotoRegister(page);
    await fillRegisterForm(page, account);
    await submitRegister(page, account);

    await expectAccountKeyDialogForNewUser(page);

    const accountKey = await captureGeneratedAccountKey(page);
    await copyAccountKey(page);
    await expect(page.getByRole('dialog').getByRole('status')).toContainText(
      'Account Key copied',
      { timeout: 1500 },
    );
    await acknowledgeAccountKey(page);
    await createEncryptedBackup(page);
    await expect(page.getByText('Account Key copied')).toHaveCount(0);

    await openMobileDrawer(page);
    await lockFromDrawer(page);
    await expectLockedDialog(page);
    await expect(page).toHaveURL(/\/$/);

    await unlockAccount(page, accountKey);
  });

  test('registration creates the encrypted backup and lands in the chat', async ({
    page,
  }) => {
    // Regression: this drives POST /api/v1/user-key-pair through the browser, so
    // a backend that rejects the unlock scheme (or any create failure) surfaces
    // here as a failure to leave the dialog and reach the composer.
    const account = makeTestAccount();

    await gotoRegister(page);
    await fillRegisterForm(page, account);
    await submitRegister(page, account);

    await expectAccountKeyDialogForNewUser(page);

    const checkbox = page.getByRole('checkbox', { name: /I’ve saved my Account Key/i });
    await expect(checkbox).toBeDisabled();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download Emergency Kit' }).click();
    const kit = await pending;
    expect(kit.suggestedFilename()).toBe('cognos-emergency-kit.txt');
    expect(await kit.failure()).toBeNull();
    await expect(
      page.getByRole('dialog').getByText(/cognos-emergency-kit\.txt/),
    ).toBeVisible();
    await expect(checkbox).toBeEnabled();
    await checkbox.check();
    await createEncryptedBackup(page);

    // Reaching the composer proves the backup POST succeeded and the vault
    // unlocked — no error toast, no stuck dialog.
    await expect(
      page.getByLabel(
        'Message Cognos - stored encrypted; sent to your provider to reply',
      ),
    ).toBeVisible();
    await expect(page.getByText(/error creating your encrypted backup/i)).toHaveCount(
      0,
    );
  });

  test('reloading the page after unlock keeps the vault unlocked', async ({ page }) => {
    const account = makeTestAccount();

    await gotoRegister(page);
    await fillRegisterForm(page, account);
    await submitRegister(page, account);

    await expectAccountKeyDialogForNewUser(page);

    const accountKey = await captureGeneratedAccountKey(page);
    await copyAccountKey(page);
    await acknowledgeAccountKey(page);
    await createEncryptedBackup(page);

    await expect(
      page.getByLabel(
        'Message Cognos - stored encrypted; sent to your provider to reply',
      ),
    ).toBeVisible();

    await page.reload();

    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole('heading', { name: /unlock your chats/i }),
    ).toBeHidden();
    await expect(
      page.getByRole('heading', { name: /save your account key/i }),
    ).toBeHidden();
    await expect(
      page.getByLabel(
        'Message Cognos - stored encrypted; sent to your provider to reply',
      ),
    ).toBeVisible();

    // Also covers reopening the app in a new tab from the same origin.
    const newPage = await page.context().newPage();
    await newPage.goto('/');
    await expect(newPage).toHaveURL(/\/$/);
    await expect(
      newPage.getByRole('heading', { name: /unlock your chats/i }),
    ).toBeHidden();
    await expect(
      newPage.getByLabel(
        'Message Cognos - stored encrypted; sent to your provider to reply',
      ),
    ).toBeVisible();
    await newPage.close();
  });

  test('reloading the page after unlock never flashes the unlock dialog', async ({
    page,
  }) => {
    const account = makeTestAccount();

    await gotoRegister(page);
    await fillRegisterForm(page, account);
    await submitRegister(page, account);

    await expectAccountKeyDialogForNewUser(page);

    const accountKey = await captureGeneratedAccountKey(page);
    await copyAccountKey(page);
    await acknowledgeAccountKey(page);
    await createEncryptedBackup(page);
    await expect(
      page.getByLabel(
        'Message Cognos - stored encrypted; sent to your provider to reply',
      ),
    ).toBeVisible();

    // Install a MutationObserver that runs from the very first script execution
    // after navigation. It records every time anything from the unlock dialog
    // appears in the DOM, so a brief flash that the post-load `toBeHidden`
    // assertion would miss is still detectable. It also records the loading
    // overlay so we can positively assert it was shown during the restore.
    await page.addInitScript(() => {
      const w = window as unknown as {
        __unlockDialogAppearances: string[];
        __restoreOverlaySeen: boolean;
      };
      w.__unlockDialogAppearances = [];
      w.__restoreOverlaySeen = false;

      const inspect = () => {
        if (
          document.querySelector('app-vault-password-dialog, .vault-password-dialog')
        ) {
          w.__unlockDialogAppearances.push('vault-password-dialog');
        }
        if (document.querySelector('.chat-shell__vault-restore')) {
          w.__restoreOverlaySeen = true;
        }
      };
      inspect();

      const observer = new MutationObserver(inspect);
      if (document.documentElement) {
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      } else {
        document.addEventListener(
          'readystatechange',
          () => {
            observer.observe(document.documentElement, {
              childList: true,
              subtree: true,
            });
          },
          { once: true },
        );
      }
    });

    // Simulate a slow network on the vault-session endpoint so any race between
    // `isRestoring` flipping false and `keyPair` becoming available has a wide
    // enough window to be observable in the DOM. Same for user-key-pair so the
    // pre-fetch period is also extended.
    await page.route('**/api/v1/vault-session', async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      await route.continue();
    });
    await page.route('**/api/v1/user-key-pair', async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      await route.continue();
    });

    await page.reload();

    await expect(
      page.getByLabel(
        'Message Cognos - stored encrypted; sent to your provider to reply',
      ),
    ).toBeVisible();

    const { appearances, overlaySeen } = await page.evaluate(() => {
      const w = window as unknown as {
        __unlockDialogAppearances: string[];
        __restoreOverlaySeen: boolean;
      };
      return {
        appearances: w.__unlockDialogAppearances ?? [],
        overlaySeen: w.__restoreOverlaySeen ?? false,
      };
    });
    expect(appearances).toEqual([]);
    expect(overlaySeen).toBe(true);
  });

  test('wrong login password shows an error', async ({ page }) => {
    await gotoLogin(page);
    await page.getByLabel('Email').fill('nobody@cognos-e2e.test');
    await page.getByLabel('Password').fill('not-the-right-password');
    await submitLogin(page);

    await expect(page.getByText(/couldn't sign you in/i)).toBeVisible();
  });
});
