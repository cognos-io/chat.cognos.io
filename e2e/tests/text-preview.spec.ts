import { expect, test } from '@playwright/test';

import { composer, provisionUnlockedAccount } from './persona-helpers';

for (const width of [390, 1280]) {
  test(
    'review a text draft and a follow-up locally at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await provisionUnlockedAccount(page);
      const box = composer(page);
      const preview = page.getByRole('button', {
        name: /^Review( history)?$/,
      });
      await expect(page.getByText('Redaction on', { exact: true })).toBeVisible({
        timeout: 3000,
      });
      if (width === 390) await expect(preview).toBeHidden();
      else await expect(preview).toBeDisabled();
      for (const [i, email] of ['lea@example.com', 'jo@example.net'].entries()) {
        const draft = 'Ask ' + email + ' about invoice A-17.';
        await box.fill(draft);
        await expect(page.locator('form mark')).toHaveText(email);
        await expect(preview).toBeInViewport();
        await expect(preview).toHaveAccessibleName(i ? 'Review history' : 'Review');
        if (width === 390) {
          const send = page.getByRole('button', { name: 'Send', exact: true });
          for (const phoneWidth of [320, 390]) {
            await page.setViewportSize({ width: phoneWidth, height: 844 });
            const left = (await preview.boundingBox())!;
            const right = (await send.boundingBox())!;
            expect(right.x - left.x - left.width).toBeGreaterThanOrEqual(8);
          }
        }
        await preview.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Review before sending' });
        await expect(dialog).toContainText(/Ask \[\[PII_EMAIL_/);
        await expect(dialog).toContainText('invoice A-17');
        if (i) {
          await expect(dialog).toContainText('Mocked assistant reply');
          const draftOnly = dialog.getByRole('button', { name: 'Just this draft' });
          await expect(draftOnly).toHaveAttribute('aria-pressed', 'false');
          await draftOnly.click();
          await expect(draftOnly).toHaveAttribute('aria-pressed', 'true');
          await expect(dialog).toContainText('For this reply only');
          await expect(dialog).not.toContainText('Mocked assistant reply');
        } else {
          await expect(dialog).toContainText('No earlier messages');
        }
        await expect(dialog).not.toContainText(email);
        await page.keyboard.press('Escape');
        await expect(preview).toBeFocused();
        await expect(box).toHaveValue(draft);
        await expect(page.getByText('Mocked assistant reply')).toHaveCount(i);
        if (i === 0) {
          await page.getByRole('button', { name: 'Send', exact: true }).click();
          await expect(page.getByText('Mocked assistant reply')).toBeVisible();
        }
      }
    },
  );
}

test('the preview shows unhidden text when detection is off', async ({ page }) => {
  await provisionUnlockedAccount(page);
  await page.goto('/account');
  await page.getByLabel('Detection').selectOption('off');
  await expect(page.getByText(/Redaction is off. New messages/)).toBeVisible();
  await page.goto('/');
  const box = composer(page);
  await expect(page.getByText('Redaction off', { exact: true })).toBeVisible();
  await box.fill('Ask lea@example.com for a reply.');
  await expect(page.locator('form mark')).toHaveCount(0);
  await page.getByRole('button', { name: 'Review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review before sending' });
  await expect(dialog).toContainText('lea@example.com');
  await expect(dialog).toContainText('Redaction is off');
  await dialog.getByRole('button', { name: 'Hide contact details' }).click();
  await expect(dialog.getByTestId('draft-text')).not.toContainText('lea@example.com');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Mocked assistant reply', { exact: true })).toBeVisible();
  await page.locator('cog-user-message').hover();
  await page.getByRole('button', { name: 'Sent message info' }).click();
  const receipt = page.getByRole('dialog', { name: 'Sent message info' });
  await expect(receipt).not.toContainText('lea@example.com');
  await expect(receipt).toContainText('[[PII_');
});

test('phone options preserve the draft and leave attachments and preview in reach', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await provisionUnlockedAccount(page);
  const box = composer(page);
  const draft = 'Call +44 7700 900123 today.';
  await box.fill(draft);
  const options = page.getByRole('button', { name: 'Message options' });
  await expect(options).toBeVisible({ timeout: 2500 });
  await expect(options).toHaveText(/\S+.* · \S+/);
  await expect(page.getByText(/(Ctrl|⌘) \+ Enter to send/)).toBeHidden();
  const selectedModel = (await options.innerText()).split(' · ')[0].trim();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const row = [];
    let right = 0;
    for (const button of [
      options,
      page.getByTestId('attach-button').locator('button'),
      page.getByRole('button', { name: 'Review' }),
      page.getByRole('button', { name: 'Send', exact: true }),
    ]) {
      const rect = (await button.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(right);
      right = rect.x + rect.width;
      row.push(rect.y + rect.height / 2);
    }
    expect(right).toBeLessThanOrEqual(width);
    expect(Math.max(...row) - Math.min(...row)).toBeLessThan(3);
  }
  await options.click();
  const sheet = page.getByRole('dialog', { name: 'Message options' });
  await expect(
    sheet.getByRole('option', { name: 'Simple', exact: true }),
  ).toBeAttached();
  await expect(sheet.getByText('Simple Assistant')).toBeVisible();
  await expect(sheet.getByText('Tools', { exact: true })).toBeVisible();
  const model = sheet.getByRole('button', { name: /^Model · .+ · (Swiss|EU|Global)$/ });
  await expect(model).toBeVisible();
  await expect(model).toContainText(selectedModel);
  await sheet
    .getByRole('combobox', { name: /Redact sensitive values/ })
    .selectOption('off');
  await expect(sheet.getByText(/Redaction is off/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await expect(page.getByText('Redaction off', { exact: true })).toBeVisible();
  await expect(page.locator('form mark')).toHaveCount(0);
  await options.click();
  await expect(sheet.getByRole('combobox')).toHaveValue('off');
  await sheet
    .getByRole('combobox', { name: /Redact sensitive values/ })
    .selectOption('simple');
  await model.click();
  await expect(page.locator('app-model-selector')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('app-model-selector')).toBeHidden();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await expect(box).toHaveValue(draft);
  await expect(page.locator('form mark')).toHaveText('+44 7700 900123');
});

test('the reply restores the codes that were sent and respects Hide sensitive values', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await provisionUnlockedAccount(page);
  const box = composer(page);
  const email = 'lea@example.com';
  const phone = '+44 7700 900123';
  const logo = page.getByRole('img', { name: 'Cognos', exact: true }).first();
  const bird = () => logo.evaluate((el) => getComputedStyle(el).backgroundImage);
  await box.fill(
    '[echo] Ask ' + email + ' to call ' + phone + ' about the £420 invoice.',
  );
  await expect(page.locator('form mark')).toHaveText([email, phone]);
  await expect.poll(bird).toContain('#covered');
  const outgoing = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/complete'),
  );
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const content = (await outgoing).postDataJSON().messages.at(-1).content;
  expect(content).toMatch(
    /Ask \[\[PII_EMAIL_[A-Z0-9]+\]\] to call \[\[PII_PHONE_[A-Z0-9]+\]\] about the £420 invoice/,
  );
  expect(content).not.toContain(email);
  expect(content).not.toContain(phone);
  const reply = page.locator('cog-assistant-message');
  await expect(reply).toContainText(email);
  await expect(reply).toContainText(phone);
  await expect.poll(bird).toContain('#covered');
  await page.setViewportSize({ width: 320, height: 650 });
  const menu = page.getByRole('button', { name: 'Conversation menu' });
  await expect(menu).toBeInViewport({ ratio: 1, timeout: 2200 });
  await menu.click();
  await page.getByText('Hide sensitive values', { exact: true }).click();
  await expect(reply).not.toContainText(email);
  await expect(reply).not.toContainText(phone);
  await expect.poll(bird).not.toContain('#covered');
  await menu.click();
  await page.getByText('Show sensitive values', { exact: true }).click();
  await expect(reply).toContainText(email);
  await expect.poll(bird).toContain('#covered');
});
