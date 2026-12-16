import { Component, inject, input, signal } from '@angular/core';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosDialogSurfaceComponent, CognosIconComponent } from '@cognos/ui-angular';

import { MessageRequest, MessageService } from '@app/services/message.service';

@Component({
  selector: 'app-request-preview',
  host: { '[class.compact]': 'compact()' },
  imports: [CognosDialogSurfaceComponent, CognosIconComponent, TranslocoModule],
  template: `
    <ng-container *transloco="let t">
      @let title = t(withFiles() ? 'chat.preview.title' : 'chat.preview.message');
      @if (!compact() || disabled() || !redactionEnabled()) {
        <span class="request-preview-status" [class.is-off]="!redactionEnabled()">
          <cog-icon [name]="redactionEnabled() ? 'shield-check' : 'eye'" [size]="15" />
          {{ t(redactionEnabled() ? 'chat.preview.on' : 'chat.preview.off') }}
        </span>
      }
      @if (!compact() || !disabled()) {
        <button
          aria-haspopup="dialog"
          type="button"
          class="request-preview-action"
          [disabled]="disabled()"
          (click)="openPreview(previewDialog)"
        >
          @if (compact()) {
            <cog-icon
              [name]="redactionEnabled() ? 'shield-check' : 'eye'"
              [size]="16"
            />
          }
          <span>{{ title }}</span>
        </button>
      }
      <dialog
        #previewDialog
        class="request-preview"
        [attr.aria-label]="title"
        (close)="clearPreview()"
      >
        <cog-dialog-surface
          [title]="title"
          [closeLabel]="t('common.close')"
          (close)="previewDialog.close()"
        >
          @if (withFiles()) {
            <p>{{ t('chat.preview.scope') }}</p>
          } @else {
            <p>
              {{
                t(
                  redactionEnabled()
                    ? 'chat.preview.draftScope'
                    : 'chat.preview.offScope'
                )
              }}
            </p>
          }
          @if (preview(); as prepared) {
            <pre>{{ prepared.prompt }}</pre>
            @for (file of prepared.files; track $index) {
              <strong>{{ t('chat.preview.filename') }}</strong>
              <bdi>{{ file.fileName || file.displayName }}</bdi>
              @if (file.textContext) {
                <pre>{{ file.textContext }}</pre>
                @if (file.contextTruncated) {
                  <p>{{ t('chat.composer.attachments.truncated') }}</p>
                }
              } @else {
                <p>{{ t('chat.preview.binary') }}</p>
              }
            }
          } @else if (previewFailed()) {
            <p role="alert">{{ t('chat.preview.failed') }}</p>
          } @else {
            <p role="status">{{ t('chat.composer.attachments.redaction.checking') }}</p>
          }
        </cog-dialog-surface>
      </dialog>
    </ng-container>
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      column-gap: var(--cog-space-100);
      font-size: var(--cog-fs-body-sm);
    }
    :host(.compact) {
      justify-content: center;
      min-width: 0;
      flex: 1;
      line-height: var(--cog-lh-body-sm);
      text-align: center;
    }
    :host(.compact) button {
      display: inline-flex;
      gap: var(--cog-space-050);
      align-items: center;
      min-height: 44px;
    }
    :host(.compact) .is-off + button {
      padding-inline: var(--cog-space-100);
    }
    :host(.compact) .is-off + button span {
      position: absolute;
      clip-path: inset(50%);
      width: 1px;
      height: 1px;
      overflow: hidden;
    }
    .request-preview-status {
      display: inline-flex;
      align-items: center;
      gap: var(--cog-space-050);
      color: var(--cog-text-subtle);
    }
    .request-preview-status.is-off {
      color: var(--cog-warning-text);
      font-weight: var(--cog-fw-semibold);
    }
    .request-preview-action:focus-visible {
      outline: var(--cog-border-width-strong) solid var(--cog-brand);
      outline-offset: var(--cog-space-025);
    }
    .request-preview-action {
      background: transparent;
      color: var(--cog-link);
      border: 0;
      cursor: pointer;
      font-size: var(--cog-fs-body-sm);
      padding-block: var(--cog-space-075);
      font-weight: var(--cog-fw-semibold);
      text-decoration: underline;
      text-underline-offset: var(--cog-space-050);
      text-decoration-color: var(--cog-selected-border);
    }
    .request-preview-action:disabled {
      color: var(--cog-text-subtlest);
      font-weight: var(--cog-fw-regular);
      text-decoration: none;
      cursor: default;
    }
    .request-preview {
      padding: 0;
      border: none;
      margin: auto;
      max-height: 85dvh;
      width: min(94vw, 38rem);
      max-width: 94vw;
      background: var(--cog-surface);
      color: var(--cog-text);
      border-radius: var(--cog-radius-lg);
      overflow-wrap: anywhere;
    }
    .request-preview pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      margin-block: var(--cog-space-150);
      padding: var(--cog-space-200);
      border-radius: var(--cog-radius-md);
      color: var(--cog-selected-text);
      background: var(--cog-selected-bg);
      font-size: var(--cog-fs-body-sm);
    }

    dialog::backdrop {
      background: var(--cog-scrim);
    }
  `,
})
export class RequestPreview {
  readonly compact = input(false);
  readonly withFiles = input.required<boolean>();
  readonly redactionEnabled = input.required<boolean>();
  readonly disabled = input.required<boolean>();
  readonly compose = input.required<() => MessageRequest>();
  private readonly messageService = inject(MessageService);

  protected readonly preview = signal<{
    prompt: string;
    files: NonNullable<MessageRequest['attachmentContexts']>;
  } | null>(null);
  protected readonly previewFailed = signal(false);
  private previewDialog?: HTMLDialogElement;
  private previewRevision = 0;

  clearPreview() {
    this.previewRevision++;
    this.preview.set(null);
    this.previewFailed.set(false);
    this.previewDialog?.close();
    this.previewDialog = undefined;
  }

  protected async openPreview(dialog: HTMLDialogElement) {
    const revision = ++this.previewRevision;
    this.previewDialog = dialog;
    dialog.showModal();
    try {
      const request = this.compose()();
      const prompt = await this.messageService.previewPrompt(request);
      if (revision === this.previewRevision)
        this.preview.set({ prompt, files: request.attachmentContexts ?? [] });
    } catch {
      if (revision === this.previewRevision) this.previewFailed.set(true);
    }
  }
}
