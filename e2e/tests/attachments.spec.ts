import { Page, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { makeTestAccount } from './fixtures';
import {
  acknowledgeAccountKey,
  captureGeneratedAccountKey,
  copyAccountKey,
  createEncryptedBackup,
  expectAccountKeyDialogForNewUser,
  expectUnlockDialog,
  fillLoginForm,
  fillRegisterForm,
  gotoLogin,
  gotoRegister,
  submitLogin,
  submitRegister,
  unlockAccount,
} from './helpers';
import { apiLogin } from './persona-helpers';

const COMPOSER_LABEL =
  'Message Cognos - stored encrypted; sent to your provider to reply';

async function provisionUnlockedAccount(page: Page) {
  const account = makeTestAccount();
  await gotoRegister(page);
  await fillRegisterForm(page, account);
  await submitRegister(page, account);
  await expectAccountKeyDialogForNewUser(page);
  const accountKey = await captureGeneratedAccountKey(page);
  await copyAccountKey(page);
  await acknowledgeAccountKey(page);
  await createEncryptedBackup(page);
  return { account, accountKey };
}

// Attachments need a saved conversation, so create one with a first message.
async function startConversation(page: Page) {
  await page.getByLabel(COMPOSER_LABEL).fill('Start a chat so I can attach files');
  await page.getByRole('button', { name: /^send$/i }).click();
  await expect(page.getByText('Mocked assistant reply')).toBeVisible();
}

function setComposerFile(page: Page, name: string, mimeType: string, body: string) {
  return page.locator('input.message-form__file-input').setInputFiles({
    name,
    mimeType,
    buffer: Buffer.from(body),
  });
}

test.describe('composer attachments', () => {
  test('the chooser explains PDFs and images before selecting a file', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    const trigger = page.getByRole('button', { name: 'Attach file', exact: true });
    const chooser = page.getByRole('dialog', { name: 'Attach file' });
    const upload = chooser.getByRole('button', { name: 'Upload file' });
    const library = chooser.getByRole('button', { name: 'From library' });
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 680 });
      // Wait for the responsive toolbar to replace its desktop trigger.
      await expect(page.getByRole('button', { name: 'Message options' })).toHaveCount(
        width === 320 ? 1 : 0,
      );
      await trigger.press('Enter');
      await expect(chooser).toBeInViewport({ ratio: 1 });
      await expect(chooser).toHaveAccessibleDescription(
        /only the text extracted from PDFs.*Crop.*photos and scans first/,
      );
      await expect(upload).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(library).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(chooser.getByRole('button', { name: 'Close' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(upload).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(chooser).toBeHidden();
      await expect(trigger).toBeFocused();
    }
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto('/account');
    await page.getByLabel('Detection').selectOption('off');
    await expect(page.getByText(/Redaction is off. New messages/)).toBeVisible();
    await page.goto('/');
    await trigger.click();
    await expect(chooser).toHaveAccessibleDescription(
      /Redaction is off.*original PDF.*Crop.*photos and scans first/,
    );
  });

  test('attach a text file on a fresh chat, send, and see the assistant reply', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);

    // The paperclip is available on a brand-new chat; attaching creates the
    // conversation (no need to send a message first).
    await expect(page.getByTestId('attach-button')).toBeVisible();

    await setComposerFile(page, 'notes.txt', 'text/plain', 'the quick brown fox');

    const chip = page.getByTestId('attachment-chip');
    await expect(chip).toBeVisible();
    await expect(chip).toContainText('notes.txt');
    await expect(chip).toContainText('Text checked · 0 redacted');

    await page.getByLabel(COMPOSER_LABEL).fill('Summarise the attached file');
    // Send is blocked until the attachment finishes processing + uploading.
    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();

    // The assistant reply confirms the turn completed with the attachment.
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();
    // The composer selection clears after a successful send.
    await expect(page.getByTestId('attachment-chip')).toHaveCount(0);
  });

  test('an unsupported file shows a translated error and does not block the composer', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    await startConversation(page);

    await setComposerFile(page, 'clip.mp4', 'video/mp4', 'not really a video');

    const chip = page.getByTestId('attachment-chip');
    await expect(chip).toBeVisible();
    await expect(chip).toContainText(/unsupported file type/i);

    // The composer is still usable: a plain text turn still sends.
    await page.getByLabel(COMPOSER_LABEL).fill('Carry on without the file');
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect(page.getByText('Mocked assistant reply')).toHaveCount(2);
  });

  test('attaching an image to a non-vision model shows a clear notice and no chip', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    // A new low-cost default may support images. Pick a text-only model.
    await page.locator('.message-form__model').click();
    await page.getByRole('option').filter({ hasText: 'Apertus' }).first().click();
    await startConversation(page);
    await setComposerFile(page, 'cat.png', 'image/png', '\x89PNG\r\n\x1a\n binary');

    await expect(page.getByText(/read images/i)).toBeVisible();
    await expect(page.getByTestId('attachment-chip')).toHaveCount(0);
  });

  test('redacts sensitive values extracted from an attachment before they reach the provider', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    await startConversation(page);

    // Capture what the client sends to the completion endpoint without breaking
    // the real backend flow (continue the request through).
    let sentContexts: Array<{ text_context?: string }> | undefined;
    let sentSystemPrompt = '';
    let sentPrompt = '';
    await page.route('**/complete', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as {
          attachment_contexts?: Array<{ text_context?: string }>;
          system_prompt?: string;
          messages?: Array<{ content: string }>;
        };
        sentContexts = body.attachment_contexts;
        sentPrompt = body.messages?.at(-1)?.content ?? '';
        sentSystemPrompt = body.system_prompt ?? '';
      }
      await route.continue();
    });

    const iban = 'DE75512108001245126199';
    const email = 'cognos@example.com';
    await setComposerFile(
      page,
      'Ava-Meyer.md',
      'text/markdown',
      `# Personal Information\n\nmy name is ${email}.\n\nMy IBAN is ${iban}\n`,
    );

    const chip = page.getByTestId('attachment-chip');
    await expect(chip).toContainText('Ava-Meyer.md');
    await expect(chip).toContainText(/Text checked · [1-9]\d* redacted/);
    await expect(chip.getByText(email)).toBeHidden();
    await chip.locator('summary').click();
    await expect(chip.getByText(email)).toBeVisible();
    await expect(chip.getByText(iban)).toBeVisible();
    await chip.locator('summary').click();
    await page.getByLabel(COMPOSER_LABEL).fill(email);
    const promptStatus = page.getByText(/Hiding 1 detail/);
    await expect(promptStatus).toBeVisible();
    await page.getByLabel(COMPOSER_LABEL).clear();
    await expect(promptStatus).toBeHidden();
    await expect(chip).toContainText('Text checked');

    // A ready file can be inspected before a message has been typed.
    await page.getByRole('button', { name: 'Review history', exact: true }).click();
    const fileOnly = page.getByRole('dialog', { name: 'Review before sending' });
    await expect(fileOnly.getByTestId('file-text')).toContainText('[[PII_');
    await expect(
      fileOnly.getByRole('button', { name: 'Send', exact: true }),
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.getByLabel(COMPOSER_LABEL).fill('Summarise for reader@example.com');
    const preview = page.getByRole('dialog', { name: 'Review before sending' });
    await expect(preview).toHaveCount(0);
    await page.getByRole('button', { name: 'Review' }).click();
    await expect(preview).toContainText('file-1', { timeout: 1500 });
    await expect(preview).not.toContainText('Ava-Meyer');
    await expect(preview).toContainText(/Summarise for \[\[PII_EMAIL_/);
    await expect(preview).not.toContainText('@');
    const preparedPrompt = await preview
      .locator('[data-testid=draft-text]')
      .textContent();
    const prepared = await preview
      .locator('[data-testid=file-text]')
      .first()
      .textContent();
    await preview.getByRole('button', { name: 'Close' }).first().click();
    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();

    await expect(page.getByText('Mocked assistant reply').nth(1)).toBeVisible();

    // The extracted text reached the provider as placeholders, never raw values.
    const text = sentContexts?.[0]?.text_context ?? '';
    const normalise = (s: string) =>
      s.replace(/\[\[PII_EMAIL_[A-Z0-9]+\]\]/g, '[email]');
    expect(normalise(sentPrompt)).toBe(normalise(preparedPrompt!));
    expect(text).toBe(prepared);
    expect(sentContexts?.[0]).toMatchObject({ display_name: 'file-1' });
    expect(JSON.stringify(sentContexts)).not.toContain('Ava-Meyer');
    expect(text).not.toContain(iban);
    expect(text).not.toContain(email);
    expect(text).toMatch(/\[\[PII_IBAN_[A-Z0-9]+\]\]/);
    expect(text).toMatch(/\[\[PII_EMAIL_[A-Z0-9]+\]\]/);

    // The model must preserve both prompt and attachment placeholders.
    expect(sentSystemPrompt).toContain('placeholders');
  });

  test('redacts fictional-record.pdf even on a model with native PDF support', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    // Pin the native-capable route even if the automatic default changes.
    await page.locator('.message-form__model').click();
    await page
      .getByRole('option')
      .filter({ hasText: 'Gemini 3.5 Flash' })
      .first()
      .click();
    await startConversation(page);
    // Recreate the launch walkthrough PDF in memory, including the real text layer.
    const sample = await page.context().newPage();
    await sample.setContent(
      '<p>Fictional record for Sofia Meyer at sofia@example.com</p>',
    );
    const pdf = await sample.pdf();
    await sample.close();
    await page.locator('input.message-form__file-input').setInputFiles({
      name: 'fictional-record.pdf',
      mimeType: 'application/pdf',
      buffer: pdf,
    });
    await expect(page.getByTestId('attachment-chip')).toBeVisible();
    for (const prompt of ['Please summarise this file.', 'Summarise it again.']) {
      await page.getByLabel(COMPOSER_LABEL).fill(prompt);
      const pending = page.waitForRequest('**/complete');
      await page.getByRole('button', { name: /^send$/i }).click();
      const request = await pending;
      const body = request.postDataJSON();
      const context = body.attachment_contexts[0];
      expect(Boolean(context.file_base64)).toBe(false);
      expect(context.text_context).toContain('Fictional record');
      expect(context.text_context).toMatch(/\[\[PII_EMAIL_[A-Z0-9]+\]\]/);
      expect(request.postData()?.includes('fictional-record.pdf')).toBe(false);
      expect(request.postData()?.includes('sofia@example.com')).toBe(false);
      expect(request.postData()?.includes(pdf.toString('base64'))).toBe(false);
      await expect(page.getByText('Mocked assistant reply')).toHaveCount(
        prompt.includes('again') ? 3 : 2,
      );
    }
  });

  test('redacts typed prompt values before they reach the provider', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    await startConversation(page);

    let sentMessages: Array<{ content?: string }> | undefined;
    await page.route('**/complete', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as {
          messages?: Array<{ content?: string }>;
        };
        sentMessages = body.messages;
      }
      await route.continue();
    });

    const email = 'jane@example.com';
    const card = '4111111111111111';
    await page
      .getByLabel(COMPOSER_LABEL)
      .fill(`Please help me with ${email} and card ${card}`);

    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();

    await expect(page.getByText('Mocked assistant reply').nth(1)).toBeVisible();

    const content = sentMessages?.at(-1)?.content ?? '';
    expect(content).not.toContain(email);
    expect(content).not.toContain(card);
    expect(content).toMatch(/\[\[PII_EMAIL_[A-Z0-9]+\]\]/);
    expect(content).toMatch(/\[\[PII_CC_[A-Z0-9]+\]\]/);
  });

  test('better mode redacts NLP-detected names before they reach the provider', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);

    await page.goto('/account');
    await page.getByLabel('Detection').selectOption('better');
    await expect(page.getByLabel('Detection')).toHaveValue('better');
    await page.goto('/');

    let sentMessages: Array<{ content?: string }> | undefined;
    await page.route('**/complete', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as {
          messages?: Array<{ content?: string }>;
        };
        sentMessages = body.messages;
      }
      await route.continue();
    });

    const prompt = 'My name is John Doe. What is my name?';
    await page.getByLabel(COMPOSER_LABEL).fill(prompt);
    await expect(page.locator('.message-form__redaction')).toContainText(
      'Hiding 1 detail',
    );

    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();

    await expect(page.getByText('Mocked assistant reply')).toBeVisible();

    const content = sentMessages?.at(-1)?.content ?? '';
    expect(content).not.toContain('John Doe');
    expect(content).toMatch(/\[\[PII_PERSON_[A-Z0-9]+\]\]/);
  });

  test('hydrates attachment redaction tokens and survives a reload', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    // Attach to a brand-new chat (no prior turn) — attaching creates the
    // conversation, mirroring the reported scenario where the attachment message
    // is the first message in the thread.
    await expect(page.getByTestId('attach-button')).toBeVisible();

    const iban = 'DE75512108001245126199';
    const email = 'cognos@example.com';
    await setComposerFile(
      page,
      'sensitive.md',
      'text/markdown',
      `# Personal Information\n\nmy name is ${email}.\n\nMy IBAN is ${iban}\n`,
    );
    await expect(page.getByTestId('attachment-chip')).toContainText('sensitive.md');

    // `[echo]` makes the mock reply with the assembled user turn (body + the
    // attachment context block), so the redaction tokens surface in a rendered
    // message and we can assert they hydrate back to the originals.
    await page.getByLabel(COMPOSER_LABEL).fill('[echo] summarise the attached file');
    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();

    // Bug 1: the mapping is associated with the conversation, so the placeholder
    // hydrates to the original value (rendered as a redacted pill) — not shown raw.
    await expect(page.getByText(email).first()).toBeVisible();
    await expect(page.getByText(iban).first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('[[PII_EMAIL_');

    // The owner sees the file chip on their message (resolved state).
    await expect(page.getByTestId('message-attachment-chip')).toContainText(
      'sensitive.md',
    );

    // Bug 2: after a reload the attachment message decrypts and the tokens still
    // hydrate from the persisted, conversation-scoped mappings.
    await page.reload();
    await expect(page.locator('body')).not.toContainText('Failed to decrypt message');
    await expect(page.getByText(email).first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('[[PII_EMAIL_');
    // The chip still resolves to the library file after reload.
    await expect(page.getByTestId('message-attachment-chip')).toContainText(
      'sensitive.md',
    );
  });

  test('a second device recovers a Message, private upload and generated image', async ({
    page,
    browser,
    baseURL,
  }) => {
    const { account, accountKey } = await provisionUnlockedAccount(page);
    await expect(page.getByTestId('attach-button')).toBeVisible();

    const body = 'the quick brown fox';
    const upload = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/v1/attachments',
    );
    await setComposerFile(page, 'cognos_test.txt', 'text/plain', body);
    const response = await upload;
    expect(response.ok()).toBe(true);
    const { data } = (await response.json()) as { data: string };
    expect(Buffer.from(data, 'base64').toString('ascii', 0, 4)).toBe('CGH1');
    await expect(page.getByTestId('attachment-chip')).toContainText('cognos_test.txt');

    await page.getByLabel(COMPOSER_LABEL).fill('whats in the file?');
    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();

    await expect(page).toHaveURL(/\/c\//);
    const chatUrl = page.url();
    const id = new URL(chatUrl).pathname.split('/').at(-1);
    const { api } = await apiLogin(account);
    try {
      const history = await api.get(`/api/v1/conversations/${id}/messages`);
      expect(history.ok()).toBe(true);
      const { items } = (await history.json()) as {
        items: { id: string; parent_message?: string }[];
      };
      const reply = items.find((item) => item.parent_message);
      expect(reply).toBeDefined();
      const image = await api.post(`/api/v1/conversations/${id}/image`, {
        data: {
          model_id: 'gemini-2-5-flash-image',
          prompt: 'A lighthouse',
          prompt_parent_message_id: reply!.id,
          request_id: 'vault-recovery-image',
        },
      });
      expect(image.ok()).toBe(true);
    } finally {
      await api.dispose();
    }

    const device = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
    try {
      const recovered = await device.newPage();
      await gotoLogin(recovered);
      await fillLoginForm(recovered, account);
      await submitLogin(recovered);
      await expectUnlockDialog(recovered);
      await unlockAccount(recovered, accountKey);
      await expect(recovered.getByLabel(COMPOSER_LABEL)).toBeVisible();
      await recovered.goto(chatUrl);
      await expect(recovered.getByText('Mocked assistant reply')).toBeVisible();
      await expect(recovered.locator('cog-image-grid img').first()).toHaveAttribute(
        'src',
        /^blob:/,
      );
      const chip = recovered.getByTestId('message-attachment-chip');
      await expect(chip).toContainText('cognos_test.txt');
      const downloadPromise = recovered.waitForEvent('download');
      await chip.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe('cognos_test.txt');
      expect(await readFile(await download.path(), 'utf8')).toBe(body);
    } finally {
      await device.close();
    }
  });

  test('attaches a previously uploaded file from the library', async ({ page }) => {
    await provisionUnlockedAccount(page);
    await expect(page.getByTestId('attach-button')).toBeVisible();

    // Upload + send so the file lands in the user's library.
    await setComposerFile(
      page,
      'libfile.txt',
      'text/plain',
      'reusable library content',
    );
    await expect(page.getByTestId('attachment-chip')).toContainText('libfile.txt');
    await page.getByLabel(COMPOSER_LABEL).fill('first use of the file');
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();
    await expect(page.getByTestId('attachment-chip')).toHaveCount(0);

    // Re-attach the same file via the library picker (no re-upload).
    await page.getByTestId('attach-button').click();
    await page.getByTestId('attach-from-library').click();
    const list = page.getByTestId('library-list');
    await expect(list).toContainText('libfile.txt');
    await expect(list).toContainText('24 B');
    await list.getByText('libfile.txt').click();
    await page.getByTestId('library-attach-selected').click();

    // It appears as a ready composer attachment again.
    await expect(page.getByTestId('attachment-chip')).toContainText('libfile.txt');
    await expect(page.getByTestId('attachment-chip')).toContainText(
      'Text checked · 0 redacted',
    );
    await page.getByLabel(COMPOSER_LABEL).fill('reuse the file');
    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.getByText('Mocked assistant reply').nth(1)).toBeVisible();

    await page.getByRole('button', { name: 'Conversation menu', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /^Delete .+\?$/ });
    await expect(dialog).toContainText('libfile.txt');
    await expect(dialog.getByRole('link', { name: 'Manage files' })).toHaveAttribute(
      'href',
      '/account/library',
    );
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Open conversation menu' }).click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await expect(dialog).toContainText('libfile.txt');
    const deleted = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' &&
        response.url().includes('/api/v1/conversations/'),
    );
    await dialog.getByRole('button', { name: 'Delete chat' }).click();
    expect((await deleted).ok()).toBeTruthy();
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole('button', { name: 'Review unused files' }).click();
    await expect(page.getByTestId('library-page-list')).toContainText('libfile.txt');
  });

  test('reusing a redacted library file in a new chat hydrates its placeholders', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    await expect(page.getByTestId('attach-button')).toBeVisible();

    const iban = 'DE75512108001245126199';
    // Upload a file with PII in chat A — redacted at processing, mappings stored
    // in the manifest and added to chat A's redaction scope on send.
    await setComposerFile(page, 'cognos_test.txt', 'text/plain', `My IBAN is ${iban}`);
    await expect(page.getByTestId('attachment-chip')).toContainText('cognos_test.txt');
    await page.getByLabel(COMPOSER_LABEL).fill('first chat');
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();

    // Start a NEW chat and reuse the same file from the library.
    await page.getByRole('button', { name: /new chat/i }).click();
    await page.getByTestId('attach-button').click();
    await page.getByTestId('attach-from-library').click();
    await page.getByTestId('library-list').getByText('cognos_test.txt').click();
    await page.getByTestId('library-attach-selected').click();
    await expect(page.getByTestId('attachment-chip')).toContainText('cognos_test.txt');

    // `[echo]` returns the assembled turn (incl. the redacted attachment block),
    // so its tokens render and must hydrate — proving the file's mappings were
    // merged into THIS new conversation, not only the one it was uploaded in.
    await page.getByLabel(COMPOSER_LABEL).fill("[echo] what's my iban?");
    const send = page.getByRole('button', { name: /^send$/i });
    await expect(send).toBeEnabled();
    await send.click();

    await expect(page.getByText(iban).first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('[[PII_IBAN_');
  });

  test('keeps an attachment available to the model on follow-up messages', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    await expect(page.getByTestId('attach-button')).toBeVisible();

    // Capture the attachment_contexts on every completion request.
    const sentContexts: Array<Array<{ attachment_id?: string }>> = [];
    await page.route('**/complete', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as {
          attachment_contexts?: Array<{ attachment_id?: string }>;
        };
        sentContexts.push(body.attachment_contexts ?? []);
      }
      await route.continue();
    });

    await setComposerFile(
      page,
      'cognos_test.txt',
      'text/plain',
      'My IBAN is DE75512108001245126199',
    );
    await expect(page.getByTestId('attachment-chip')).toContainText('cognos_test.txt');
    await page.getByLabel(COMPOSER_LABEL).fill("what's my iban?");
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();

    const beforeFollowUp = sentContexts.length;

    // Follow-up turn with NO new attachment.
    await page.getByLabel(COMPOSER_LABEL).fill("what's my name?");
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect(page.getByText('Mocked assistant reply')).toHaveCount(2);

    // The follow-up completion must still carry the attachment context, so the
    // stateless model can answer about the file it was given earlier.
    const followUpRequests = sentContexts.slice(beforeFollowUp);
    expect(followUpRequests.length).toBeGreaterThan(0);
    expect(JSON.stringify(sentContexts)).not.toContain('cognos_test.txt');
    expect(JSON.stringify(followUpRequests)).toContain('previous-file-1');
    await page.getByLabel(COMPOSER_LABEL).fill('Write a greeting.');
    await page.getByRole('button', { name: 'Review history', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Review before sending' });
    await expect(review).toContainText('previous-file-1');
    await expect(review).not.toContainText('DE75512108001245126199');
    await review.getByRole('button', { name: 'Just this draft' }).click();
    await expect(review).toContainText('No memory or files');
    await expect(review).not.toContainText('previous-file-1');
    await review.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Mocked assistant reply')).toHaveCount(3);
    expect(sentContexts.at(-1)).toEqual([]);
    expect(
      followUpRequests.some((contexts) => contexts.some((c) => !!c.attachment_id)),
    ).toBe(true);
  });

  test('dedupes an identical re-upload to a single library entry', async ({ page }) => {
    await provisionUnlockedAccount(page);
    await expect(page.getByTestId('attach-button')).toBeVisible();

    const content = 'identical bytes for dedup';
    await setComposerFile(page, 'dup.txt', 'text/plain', content);
    await expect(page.getByTestId('attachment-chip')).toContainText('dup.txt');
    await page.getByLabel(COMPOSER_LABEL).fill('first');
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();

    // Re-select the exact same file: it is reused from the library, not uploaded
    // again, so the library still holds a single entry.
    await setComposerFile(page, 'dup.txt', 'text/plain', content);
    await expect(page.getByTestId('attachment-chip')).toContainText('dup.txt');

    await page.getByTestId('attach-button').click();
    await page.getByTestId('attach-from-library').click();
    await expect(page.getByTestId('library-list').locator('li')).toHaveCount(1);
  });

  test('library page renames a file and removing it tombstones it in chats', async ({
    page,
  }) => {
    await provisionUnlockedAccount(page);
    await expect(page.getByTestId('attach-button')).toBeVisible();

    await setComposerFile(page, 'managed.txt', 'text/plain', 'managed library file');
    await expect(page.getByTestId('attachment-chip')).toContainText('managed.txt');
    await page.getByLabel(COMPOSER_LABEL).fill('use the managed file');
    await page.getByRole('button', { name: /^send$/i }).click();
    await expect(page.getByText('Mocked assistant reply')).toBeVisible();
    const chatUrl = page.url();

    // Open the library management page.
    await page.goto('/account/library');
    const list = page.getByTestId('library-page-list');
    await expect(list).toContainText('managed.txt');

    // Open the file's action sheet and rename it.
    await page.getByRole('button', { name: 'File actions' }).first().click();
    await page.getByRole('button', { name: 'Rename' }).click();
    await page.getByTestId('library-rename-input').fill('renamed.txt');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(list).toContainText('renamed.txt');

    // The reference count links to the chats that use the file: click it and
    // follow the link back to the conversation. Use an exact name so we hit the
    // reference button, not the card (whose a11y name includes the same text).
    await page.getByRole('button', { name: 'In 1 chats', exact: true }).click();
    const usages = page.getByTestId('library-usages-list');
    await expect(usages.getByRole('link')).toHaveCount(1);
    await usages.getByRole('link').first().click();
    await expect(page).toHaveURL(chatUrl);

    // Return to the library, open the action sheet again, and remove it.
    await page.goto('/account/library');
    await page.getByRole('button', { name: 'File actions' }).first().click();
    await page.getByRole('button', { name: 'Remove' }).click();
    const remove = page.getByRole('dialog', { name: 'Remove renamed.txt?' });
    await expect(remove.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await remove.getByRole('button', { name: 'Remove file' }).click();
    await expect(page.getByTestId('library-page-list')).toHaveCount(0);

    await expect(page.getByText('File removed from Library')).toBeVisible({
      timeout: 1500,
    });

    // Back in the chat that used it, the message now shows a removed tombstone.
    await page.goto(chatUrl);
    await expect(page.getByTestId('message-attachment-tombstone')).toBeVisible();
    await expect(page.getByTestId('message-attachment-chip')).toHaveCount(0);
  });

  test('removing a selected attachment clears it before send', async ({ page }) => {
    await provisionUnlockedAccount(page);
    await startConversation(page);

    await setComposerFile(page, 'remove-me.txt', 'text/plain', 'discard this');
    await expect(page.getByTestId('attachment-chip')).toBeVisible();

    await page.getByRole('button', { name: /remove remove-me\.txt/i }).click();
    await expect(page.getByTestId('attachment-chip')).toHaveCount(0);
  });
});
