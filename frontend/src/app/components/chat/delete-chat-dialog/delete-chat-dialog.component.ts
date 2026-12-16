import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosDialogActionsComponent,
  CognosDialogSurfaceComponent,
} from '@cognos/ui-angular';

import { Conversation } from '@app/interfaces/conversation';
import { MessageService } from '@app/services/message.service';
import { cognosDialogOptions } from '@app/utils/dialog-options';

export function confirmChatDeletion(
  dialog: Dialog,
  i18n: TranslocoService,
  conversation: Conversation,
) {
  const title = i18n.translate('chat.deleteChat.title', {
    title: conversation.decryptedData.title || i18n.translate('chat.header.newChat'),
  });
  return dialog.open<{ hasFiles: boolean }>(DeleteChatDialogComponent, {
    ...cognosDialogOptions(title),
    data: { title, conversation },
  }).closed;
}

@Component({
  imports: [
    CognosButtonComponent,
    CognosDialogActionsComponent,
    CognosDialogSurfaceComponent,
    RouterLink,
    TranslocoModule,
  ],
  selector: 'app-delete-chat-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    ul {
      overflow-wrap: anywhere;
      padding-inline-start: var(--cog-space-200);
    }
    a {
      color: var(--cog-text);
      text-decoration: underline;
    }
  `,
  template: `
    <cog-dialog-surface
      *transloco="let t"
      [title]="data.title"
      [closeLabel]="t('common.close')"
      [footer]="true"
      (close)="dialog.close()"
    >
      <p>{{ t('chat.deleteChat.body') }}</p>
      @if (files().length) {
        <ul>
          @for (file of files(); track $index) {
            <li>
              <bdi>{{ file }}</bdi>
            </li>
          }
        </ul>
      }
      <a routerLink="/account/library" (click)="dialog.close()">{{
        t('chat.deleteChat.manage')
      }}</a>
      <cog-dialog-actions cogDialogFooter>
        <cog-button appearance="subtle" (click)="dialog.close()">{{
          t('common.cancel')
        }}</cog-button>
        <cog-button
          appearance="danger"
          (click)="dialog.close({ hasFiles: files().length > 0 })"
          >{{ t('chat.deleteChat.confirm') }}</cog-button
        >
      </cog-dialog-actions>
    </cog-dialog-surface>
  `,
})
export class DeleteChatDialogComponent {
  readonly dialog = inject(DialogRef<{ hasFiles: boolean }>);
  readonly data: { title: string; conversation: Conversation } = inject(DIALOG_DATA);
  readonly files = toSignal(
    inject(MessageService).recentUploadNames(this.data.conversation),
    { initialValue: [] },
  );
}
