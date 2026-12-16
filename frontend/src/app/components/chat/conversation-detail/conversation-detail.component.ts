import { Dialog } from '@angular/cdk/dialog';
import { CommonModule } from '@angular/common';
import {
  Component,
  Injector,
  Input,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosIconButtonComponent,
  CognosIconComponent,
} from '@cognos/ui-angular';

import { WorkspaceContextBadgeComponent } from '@app/components/chat/workspace-context-badge/workspace-context-badge.component';
import { LoadingIndicatorComponent } from '@app/components/loading-indicator/loading-indicator.component';
import { BillingService } from '@app/services/billing.service';
import { BookmarkService } from '@app/services/bookmark.service';
import { ConversationService } from '@app/services/conversation.service';
import { MessageService, MessageStatus } from '@app/services/message.service';
import { OrganisationService } from '@app/services/organisation.service';
import { ProjectService } from '@app/services/project.service';
import { VaultService } from '@app/services/vault.service';
import { cognosDialogOptions } from '@app/utils/dialog-options';
import { orgBlockAppliesToConversation } from '@app/utils/org-billing-block';

import { ConversationMinimapComponent } from '../conversation-minimap/conversation-minimap.component';
import { MessageFormComponent } from '../message-form/message-form.component';
import { MessageListComponent } from '../message-list/message-list.component';
import {
  TemporaryMessageDialogComponent,
  expiringDurations,
} from '../temporary-message-dialog/temporary-message-dialog.component';

@Component({
  selector: 'app-conversation-detail',
  standalone: true,
  imports: [
    CommonModule,
    MessageFormComponent,
    MessageListComponent,
    ConversationMinimapComponent,
    LoadingIndicatorComponent,
    CognosButtonComponent,
    CognosIconButtonComponent,
    CognosIconComponent,
    WorkspaceContextBadgeComponent,
    TranslocoModule,
  ],
  template: `
    <div class="conversation-detail" *transloco="let t">
      @if (isFetching()) {
        <app-loading-indicator></app-loading-indicator>
      } @else {
        <div class="conversation-detail__messages">
          <app-message-list
            class="conversation-detail__message-list"
            [messages]="(messages | async) ?? []"
            [messageSending]="isSending()"
            [loadingMessages]="isLoadingMoreMessages()"
            (nextPage)="messageService.nextPage()"
            (atBottom)="messagesAtBottom.set($event)"
          ></app-message-list>

          <app-conversation-minimap
            (jumpTo)="messageListEl()?.scrollToMessage($event)"
          ></app-conversation-minimap>

          @if (!messagesAtBottom() && ((messages | async) ?? []).length !== 0) {
            <div class="conversation-detail__jump">
              <cog-icon-button
                name="chevron-down"
                size="lg"
                [title]="t('chat.conversation.scrollToBottom')"
                (click)="messageListEl()?.scrollToBottom()"
              />
            </div>
          }
        </div>

        @if (messageService.usageNotice(); as notice) {
          <p class="conversation-detail__retry" role="alert">{{ t(notice) }}</p>
        }
        @if (messageService.sendFailed()) {
          <div class="conversation-detail__retry" role="alert">
            <cog-icon name="triangle-alert" [size]="18" tone="danger" />
            <div class="conversation-detail__retry-copy">
              <p class="conversation-detail__retry-title">
                {{ t('chat.retry.title') }}
              </p>
              <p class="conversation-detail__retry-body">{{ t('chat.retry.body') }}</p>
            </div>
            <cog-button
              appearance="default"
              icon="rotate-cw"
              (click)="messageService.retryFailedSend()"
            >
              {{ t('chat.retry.action') }}
            </cog-button>
          </div>
        }

        <div class="conversation-detail__composer">
          @if (showWorkspaceCue()) {
            <div class="conversation-detail__workspace-cue">
              <app-workspace-context-badge [orgName]="billedOrgName()" />
            </div>
          }
          @if (canChooseHistory() || temporary()) {
            <div class="conversation-detail__privacy">
              @if (canChooseHistory()) {
                @if (!temporary()) {
                  <button type="button" aria-haspopup="dialog" (click)="chooseExpiry()">
                    <cog-icon name="lock" [size]="14" />
                    {{ t('chat.empty.saved') }}
                    @if (expiryKey(); as key) {
                      · {{ t('chat.temporary.durations.' + key) }}
                    }
                    <cog-icon name="chevron-down" [size]="14" />
                  </button>
                }
                <button
                  type="button"
                  role="switch"
                  [attr.aria-checked]="temporary()"
                  (click)="toggleHistory()"
                >
                  <cog-icon [name]="temporary() ? 'check' : 'rotate-cw'" [size]="14" />
                  {{ t('chat.empty.temporaryChat') }}
                </button>
              }
              @if (temporary()) {
                <span class="conversation-detail__disclosure">
                  {{ t('chat.empty.outcomeTemp') }}
                  <strong>{{ t('chat.empty.lockWarning') }}</strong>
                </span>
              }
            </div>
          }
          <app-message-form></app-message-form>
          <p class="conversation-detail__disclaimer">
            {{ t('chat.accuracyDisclaimer') }}
          </p>
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      width: 100%;
      height: 100%;
      min-height: 0;
      flex: 1;
    }

    .conversation-detail {
      display: grid;
      width: 100%;
      height: 100%;
      min-height: 0;
      grid-template-rows: minmax(0, 1fr) auto;
    }

    .conversation-detail__messages {
      position: relative;
      display: flex;
      min-height: 0;
      flex-direction: column;
    }

    .conversation-detail__message-list {
      min-height: 0;
      flex: 1;
    }

    .conversation-detail__jump {
      position: absolute;
      right: var(--cog-space-200);
      bottom: var(--cog-space-200);
    }

    .conversation-detail__retry {
      display: flex;
      align-items: center;
      gap: var(--cog-space-150);
      width: 100%;
      max-width: var(--chat-container-width);
      margin: var(--cog-space-150) auto 0;
      padding: var(--cog-space-150);
      border: var(--cog-border-width) solid var(--cog-danger-border);
      border-radius: var(--cog-radius-md);
      background: var(--cog-danger-bg);
    }

    .conversation-detail__privacy {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: var(--cog-space-050) var(--cog-space-150);
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body-sm);
      margin-bottom: var(--cog-space-075);
      text-align: center;
    }
    .conversation-detail__privacy button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--cog-space-075);
      min-height: var(--cog-space-500);
      padding-inline: var(--cog-space-100);
      border-radius: var(--cog-radius-md);
      border: var(--cog-border-width) solid var(--cog-border);
      background: var(--cog-surface);
      font: inherit;
      cursor: pointer;
      color: var(--cog-text);
    }
    .conversation-detail__privacy button:hover {
      background: var(--cog-surface-hover);
    }
    .conversation-detail__privacy button:focus-visible {
      outline: var(--cog-border-width-strong) solid var(--cog-brand);
      outline-offset: var(--cog-space-025);
    }
    .conversation-detail__privacy button[aria-haspopup],
    .conversation-detail__privacy button[aria-checked='true'] {
      background: var(--cog-shell-yellow);
      color: var(--cog-shell-ink);
      border-color: var(--cog-shell-yellow);
      font-weight: var(--cog-fw-semibold);
    }
    .conversation-detail__disclosure {
      flex-basis: 100%;
      font-size: var(--cog-fs-caption);
      line-height: var(--cog-lh-caption);
      text-wrap: balance;
    }

    .conversation-detail__retry-copy {
      flex: 1;
      min-width: 0;
    }

    .conversation-detail__retry-title {
      margin: 0;
      color: var(--cog-text);
      font-size: var(--cog-fs-body-sm);
      font-weight: var(--cog-fw-semibold);
    }

    .conversation-detail__retry-body {
      margin: var(--cog-space-025) 0 0;
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-caption);
      line-height: var(--cog-lh-caption);
    }

    .conversation-detail__composer {
      width: 100%;
      max-width: var(--chat-container-width);
      margin: 0 auto;
      padding-top: var(--cog-space-150);
      padding-inline: var(--cog-space-200);
    }

    /* Billing-context cue above the composer — persistent while the account
       holds Org memberships, so the billed context is never ambiguous. */
    .conversation-detail__workspace-cue {
      display: flex;
      justify-content: flex-start;
      margin-bottom: var(--cog-space-075);
    }

    /* Persistent, unobtrusive accuracy disclaimer under the composer — the
       standard "AI can make mistakes" affordance. */
    .conversation-detail__disclaimer {
      margin: var(--cog-space-075) 0 var(--cog-space-050);
      text-align: center;
      color: var(--cog-text-subtlest);
      font-size: var(--cog-fs-caption);
      line-height: var(--cog-lh-caption);
    }

    /* On mobile the composer fills the width edge-to-edge — the outer padding
       wastes scarce horizontal space. */
    @media (max-width: 640px) {
      .conversation-detail__composer {
        padding-top: var(--cog-space-100);
        padding-inline: 0;
      }
    }
  `,
})
export class ConversationDetailComponent {
  private readonly _form = viewChild(MessageFormComponent);

  confirmLeave(): boolean {
    return this._form()?.confirmLeave() ?? true;
  }

  private readonly _conversationService = inject(ConversationService);
  private readonly _bookmarkService = inject(BookmarkService);
  private readonly _vault = inject(VaultService);
  private readonly _route = inject(ActivatedRoute);
  private readonly _router = inject(Router);
  private readonly _workspaces = inject(OrganisationService);
  private readonly _projectService = inject(ProjectService);
  private readonly _billing = inject(BillingService);

  // Guards repeated loads: bookmarks are (re)loaded once per active conversation.
  private _bookmarksLoadedFor?: string;

  readonly messageListEl = viewChild(MessageListComponent);

  readonly messageService = inject(MessageService);
  private readonly dialog = inject(Dialog);
  private readonly i18n = inject(TranslocoService);
  readonly temporary = this._conversationService.isTemporaryConversation;
  readonly canChooseHistory = computed(
    () =>
      !this._conversationService.conversation() &&
      !this.messageService.messages().length &&
      !this.isSending(),
  );
  readonly expiryKey = computed(
    () =>
      expiringDurations.find(
        ({ value }) =>
          value && value === this._conversationService.expirationDuration(),
      )?.key,
  );

  toggleHistory(): void {
    this._conversationService.setIsTemporaryConversation(!this.temporary());
  }

  chooseExpiry(): void {
    this.dialog.open(
      TemporaryMessageDialogComponent,
      cognosDialogOptions(this.i18n.translate('chat.temporary.title')),
    );
  }
  readonly isFetching = computed(
    () => this.messageService.status() === MessageStatus.Fetching,
  );
  readonly isSending = computed(
    () => this.messageService.status() === MessageStatus.Sending,
  );
  readonly isLoadingMoreMessages = computed(
    () => this.messageService.status() === MessageStatus.LoadingMoreMessages,
  );

  readonly messagesAtBottom = signal(true);

  // The Organisation this conversation bills to, or null when personal.
  // Attribution follows Project scope (an org-owned Project bills the org),
  // NEVER the last-viewed Workspace (spec §5.2).
  readonly billedOrgName = computed(() => {
    const projectId = this._conversationService.conversation()?.record.project;
    if (!projectId) {
      return null;
    }
    const project = this._projectService
      .projects()
      .find((candidate) => candidate.record.id === projectId);
    return this._workspaces.orgName(project?.record.organisation);
  });

  // The cue only earns its place once it disambiguates something: the account
  // holds Org memberships AND either this chat bills an org, or the user is
  // sitting in an org Workspace while composing a personally-billed chat
  // (Nils's friction #1 — a client memo drafted on his own plan by mistake).
  readonly showWorkspaceCue = computed(
    () =>
      this._workspaces.hasMemberships() &&
      (this.billedOrgName() !== null || this._workspaces.isOrgWorkspace()),
  );

  // A send-block banner is active for THIS conversation: either the personal
  // sending lock, or an org billing pause scoped to the Organisation this
  // conversation bills to (never another org's, never personal chats). Used to
  // keep the last turn in view while
  // the banner explains the block.
  readonly sendBlocked = computed(
    () =>
      this._billing.isSendingLocked() ||
      orgBlockAppliesToConversation(
        this._billing.orgSendBlock(),
        this._conversationService.conversation()?.record.project,
        this._projectService.projects(),
      ),
  );

  @Input()
  set conversationId(conversationId: string) {
    this._conversationService.selectConversation$.next(conversationId ?? '');
  }

  get messages() {
    return this.messageService.messages$;
  }

  constructor() {
    const injector = inject(Injector);
    this.messageService.messages$.pipe(takeUntilDestroyed()).subscribe(() => {
      if (this.messagesAtBottom()) {
        // Measure the new message and composer together after Angular commits
        // the view. A timer can run while the reply is still a loading indicator.
        afterNextRender(
          () => {
            if (this.messagesAtBottom()) this.messageListEl()?.followReply();
          },
          { injector },
        );
      }
    });

    // When a send-block banner appears it squeezes the thread from the top;
    // keep the user's last turn (their kept, unsent words) scrolled into view
    // instead of letting the banner push it off-screen. setTimeout lets the
    // layout settle before measuring.
    effect(() => {
      if (this.sendBlocked()) {
        setTimeout(() => this.messageListEl()?.scrollToBottom(), 0);
      }
    });

    // Load this conversation's bookmarks once it's the active, persisted chat
    // and the vault is unlocked (bookmarks are sealed to the user's vault key).
    effect(() => {
      const conversation = this._conversationService.conversation();
      const unlocked = !!this._vault.keyPair();
      const id = conversation?.record.id;
      if (
        !id ||
        !unlocked ||
        this._conversationService.isTemporaryConversation() ||
        this._bookmarksLoadedFor === id
      ) {
        return;
      }
      this._bookmarksLoadedFor = id;
      this._bookmarkService.loadForConversation(id).subscribe({
        error: () => {
          // Allow a later retry if the load failed.
          if (this._bookmarksLoadedFor === id) {
            this._bookmarksLoadedFor = undefined;
          }
        },
      });
    });

    // Arriving from the bookmarks settings page with ?m=<messageId> jumps to
    // that message once it's rendered. It may be paginated out, so retry a few
    // times before giving up quietly, then clear the param.
    this._route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const messageId = params.get('m');
      if (messageId) {
        this.scrollToBookmarkedMessage(messageId, 5);
      }
    });
  }

  private scrollToBookmarkedMessage(messageId: string, retries: number): void {
    setTimeout(() => {
      const found = this.messageListEl()?.scrollToMessage(messageId) ?? false;
      if (found || retries <= 0) {
        this.clearJumpParam();
        return;
      }
      this.scrollToBookmarkedMessage(messageId, retries - 1);
    }, 150);
  }

  private clearJumpParam(): void {
    this._router.navigate([], {
      relativeTo: this._route,
      queryParams: { m: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
