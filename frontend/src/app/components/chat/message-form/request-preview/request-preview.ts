import { Component, inject, input, signal } from '@angular/core';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosDialogSurfaceComponent } from '@cognos/ui-angular';

import { MessageRequest, MessageService } from '@app/services/message.service';

@Component({
  selector: 'app-request-preview',
  imports: [CognosDialogSurfaceComponent, TranslocoModule],
  template: `
    <ng-container *transloco="let t">
      <button
        type="button"
        class="request-preview-action"
        [disabled]="disabled()"
        (click)="openPreview(previewDialog)"
      >
        {{ t('chat.preview.title') }}
      </button>
      <dialog
        #previewDialog
        class="request-preview"
        [attr.aria-label]="t('chat.preview.title')"
        (close)="clearPreview()"
      >
        <cog-dialog-surface
          [title]="t('chat.preview.title')"
          [closeLabel]="t('common.close')"
          (close)="previewDialog.close()"
        >
          <p>{{ t('chat.preview.scope') }}</p>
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
      display: grid;
    }
    .request-preview-action {
      background: transparent;
      color: var(--cog-link);
      border: 0;
      cursor: pointer;
      font-size: var(--cog-fs-body-sm);
      padding: var(--cog-space-075);
    }
    .request-preview-action:disabled {
      color: var(--cog-text-muted);
      cursor: default;
    }
    .request-preview {
      padding: 0;
      border: none;
      margin: auto;
      max-height: 85dvh;
      max-width: 94vw;
      background: var(--cog-surface);
      color: var(--cog-text);
      border-radius: var(--cog-radius-md);
      overflow-wrap: anywhere;
    }
    .request-preview pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      padding: var(--cog-space-100);
      background: var(--cog-input-bg);
      font-size: var(--cog-fs-body-sm);
    }

    dialog::backdrop {
      background: var(--cog-scrim);
    }
  `,
})
export class RequestPreview {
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
    const request = this.compose()();
    try {
      const prompt = await this.messageService.previewPrompt(request);
      if (revision === this.previewRevision)
        this.preview.set({ prompt, files: request.attachmentContexts ?? [] });
    } catch {
      if (revision === this.previewRevision) this.previewFailed.set(true);
    }
  }
}
