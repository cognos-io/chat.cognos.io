import { Dialog } from '@angular/cdk/dialog';
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  computed,
  effect,
  inject,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';

import { ReplaySubject, fromEvent, takeUntil } from 'rxjs';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { InfiniteScrollModule } from 'ngx-infinite-scroll';

import {
  CognosButtonComponent,
  CognosSectionMessageComponent,
} from '@cognos/ui-angular';

import { EditConversationDialogComponent } from '@app/components/edit-conversation-dialog/edit-conversation-dialog.component';
import { LoadingIndicatorComponent } from '@app/components/loading-indicator/loading-indicator.component';
import { FirstValue } from '@app/components/onboarding/first-value/first-value';
import { Message } from '@app/interfaces/message';
import { ConversationService } from '@app/services/conversation.service';
import { FirstValueJourney } from '@app/services/first-value-journey';
import { ModelService } from '@app/services/model.service';
import { cognosDialogOptions } from '@app/utils/dialog-options';
import { regionBadgeKey } from '@app/utils/region';
import { scrollMessageIntoView } from '@app/utils/scroll-to-message';

import { MessageListItemComponent } from '../message-list-item/message-list-item.component';
import { expiringDurations } from '../temporary-message-dialog/temporary-message-dialog.component';

@Component({
  selector: 'app-message-list',
  standalone: true,
  imports: [
    MessageListItemComponent,
    LoadingIndicatorComponent,
    InfiniteScrollModule,
    CognosButtonComponent,
    CognosSectionMessageComponent,
    FirstValue,
    TranslocoModule,
  ],
  template: `
    <div
      #wrapper
      class="message-list"
      *transloco="let t"
      infiniteScroll
      (scrolledUp)="onScrollUp()"
      [scrollWindow]="false"
    >
      @if (loadingMessages) {
        <app-loading-indicator></app-loading-indicator>
      }

      @for (message of messages; track message.record_id || $index) {
        <app-message-list-item [message]="message"></app-message-list-item>
      } @empty {
        <div class="message-list__empty-shell">
          <div class="message-list__circle message-list__circle--one"></div>
          <div class="message-list__circle message-list__circle--two"></div>
          <div class="message-list__circle message-list__circle--three"></div>

          <div class="message-list__empty">
            @if (
              firstValueJourney.visible() &&
              !conversationService.isTemporaryConversation()
            ) {
              <app-first-value />
            } @else if (conversationService.isTemporaryConversation()) {
              <cog-section-message
                [title]="t('chat.empty.incognitoTitle')"
                tone="success"
              >
                {{ t('chat.empty.incognitoBody') }}
                @if (selectedModel(); as model) {
                  <div>
                    @if (model.providerName) {
                      <strong>{{ model.providerName }}</strong> ·
                    }
                    {{ t('chat.privacy.rows.region') }} ·
                    {{ t('chat.privacy.gateway.' + regionBadgeKey(model)) }}
                  </div>
                }
              </cog-section-message>
            }
          </div>
        </div>
      }

      @if (messageSending) {
        <app-loading-indicator></app-loading-indicator>
      }

      @if (
        conversationService.conversation() &&
        expirationDurationKey() &&
        expirationDurationKey() !== 'off' &&
        !conversationService.isTemporaryConversation()
      ) {
        <div class="message-list__banner">
          <cog-button
            appearance="default"
            icon="rotate-cw"
            (click)="onEditConversation()"
          >
            {{
              t('chat.message.disappearAfter', {
                duration: t('chat.temporary.durations.' + expirationDurationKey()),
              })
            }}
          </cog-button>
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 100%;
      flex-grow: 1;
    }

    .message-list {
      position: relative;
      display: flex;
      flex-direction: column;
      flex-grow: 1;
      overflow-y: auto;
      overflow-anchor: none;
      padding-block: var(--cog-space-050);
    }

    .message-list__empty-shell {
      position: relative;
      display: grid;
      min-height: 100%;
      flex: 1;
      grid-template-rows: 1fr;
      gap: var(--cog-space-300);
      padding: var(--cog-space-075) 0;
    }

    .message-list__empty {
      position: relative;
      z-index: 1;
      display: grid;
      width: 100%;
      max-width: min(100%, 960px);
      gap: var(--cog-space-300);
      align-self: start;
      justify-self: center;
    }

    .message-list__banner {
      display: flex;
      justify-content: center;
      margin-top: var(--cog-space-150);
    }

    .message-list__circle {
      position: absolute;
      border-radius: var(--cog-radius-pill);
      filter: blur(52px);
      opacity: 0.5;
    }

    .message-list__circle--one {
      top: 15%;
      left: 8%;
      width: 140px;
      height: 140px;
      background: color-mix(in srgb, var(--cog-info) 20%, transparent);
    }

    .message-list__circle--two {
      right: 12%;
      bottom: 10%;
      width: 180px;
      height: 180px;
      background: color-mix(in srgb, var(--cog-loz-purple-fg) 20%, transparent);
    }

    .message-list__circle--three {
      top: 34%;
      right: 16%;
      width: 120px;
      height: 120px;
      background: color-mix(in srgb, var(--cog-success) 18%, transparent);
    }

    @media (max-width: 767px) {
      .message-list__empty-shell,
      .message-list__empty {
        gap: var(--cog-space-200);
      }

      .message-list__circle--one,
      .message-list__circle--two,
      .message-list__circle--three {
        width: 96px;
        height: 96px;
      }
    }
  `,
})
export class MessageListComponent implements AfterViewInit, OnDestroy {
  @Input() messages: Message[] = [];
  @Input() messageSending = false;
  @Input() loadingMessages = false;

  @Output() readonly nextPage = new EventEmitter<void>();
  @Output() readonly atBottom = new EventEmitter<boolean>();

  private readonly _dialog = inject(Dialog);
  private readonly _transloco = inject(TranslocoService);
  private readonly _items = viewChildren(MessageListItemComponent, {
    read: ElementRef,
  });
  private readonly _wrapper = viewChild('wrapper', { read: ElementRef });
  private readonly _firstLoad = signal(true);
  private readonly _atBottom = signal(true);
  private _followPosition: number | undefined;
  private destroyed$: ReplaySubject<boolean> = new ReplaySubject(1);

  readonly conversationService = inject(ConversationService);
  protected readonly selectedModel = inject(ModelService).selectedModel;
  protected readonly regionBadgeKey = regionBadgeKey;
  readonly firstValueJourney = inject(FirstValueJourney);

  // The translation key for the active disappearing-message duration
  // ('off' | 'hours24' | …), resolved against chat.temporary.durations.*.
  public readonly expirationDurationKey = computed(() => {
    let duration = this.conversationService.conversation()?.record
      .expiry_duration as string;

    if (!duration) {
      duration = this.conversationService.expirationDuration();
    }
    return expiringDurations.find((x) => x.value === duration)?.key;
  });

  constructor() {
    effect(() => {
      this.atBottom.emit(this._atBottom());
    });

    // Markdown can finish laying out after the final message event, including
    // when the optimistic pair is replaced by the saved messages. Watch only
    // this turn and leave readers who have scrolled up where they are.
    effect((cleanup) => {
      const turn = this._items().slice(-2);
      if (!turn.length || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        if (this._atBottom()) this.followReply();
      });
      for (const item of turn) observer.observe(item.nativeElement);
      cleanup(() => observer.disconnect());
    });
  }

  followReply(): void {
    if (!this.messages.length) return;
    const wrapper = this._wrapper()?.nativeElement as HTMLElement | undefined;
    const reply = wrapper?.querySelector(
      'app-message-list-item:last-of-type cog-assistant-message',
    );
    if (
      wrapper &&
      reply &&
      reply.getBoundingClientRect().height > wrapper.clientHeight
    ) {
      const offset =
        reply.getBoundingClientRect().top - wrapper.getBoundingClientRect().top;
      // A streamed reply can grow past the top between frames. Align its
      // start only while the reader is still following the new answer.
      this._followPosition = undefined;
      wrapper.scrollTop += offset;
      this._atBottom.set(
        wrapper.scrollTop + wrapper.clientHeight >= wrapper.scrollHeight - 1,
      );
      return;
    }
    this.scrollToBottom(false);
  }

  scrollToBottom(smooth: boolean = true): void {
    const wrapper = this._wrapper()?.nativeElement;
    wrapper?.scroll({
      top: wrapper.scrollHeight,
      left: 0,
      behavior: smooth ? 'smooth' : 'instant',
    });
    this._followPosition = smooth ? undefined : wrapper?.scrollTop;
  }

  /**
   * Scroll a message into view by its persisted record id (used by the minimap
   * and bookmark jump). Returns false when the message isn't in the currently
   * rendered branch/page (paginated out, temporary chat, or still streaming).
   */
  scrollToMessage(recordId: string, smooth: boolean = true): boolean {
    return scrollMessageIntoView(this._wrapper()?.nativeElement, recordId, smooth);
  }

  onScrollUp(): void {
    this.nextPage.emit();
  }

  onEditConversation(): void {
    this._dialog.open(EditConversationDialogComponent, {
      ...cognosDialogOptions(
        this._transloco.translate('dialogs.editConversation.title'),
      ),
      data: {
        conversationId: this.conversationService.conversation()?.record.id ?? '',
      },
    });
  }

  ngAfterViewInit(): void {
    if (this._firstLoad()) {
      if (this.messages.length) this.scrollToBottom(false);
      this._firstLoad.set(false);
    }

    const wrapper = this._wrapper()?.nativeElement;
    if (!wrapper) {
      return;
    }

    // Pagination may finish mid-scroll. Stop following new messages as soon as
    // the reader leaves the bottom, before another page can pull them back.
    const scroll$ = fromEvent(wrapper, 'scroll').pipe(takeUntil(this.destroyed$));

    scroll$.subscribe(() => {
      if (!this.messages.length) return;
      // An instant scroll queues its event. By delivery the next streamed
      // chunk can already have increased scrollHeight. Only a change in
      // position means the reader actually moved away from the answer.
      if (wrapper.scrollTop === this._followPosition) return;
      this._followPosition = undefined;
      const threshold = 24;
      const position = wrapper.scrollTop + wrapper.offsetHeight;
      const height = wrapper.scrollHeight;
      this._atBottom.set(position > height - threshold);
    });
  }

  ngOnDestroy(): void {
    this.destroyed$.next(true);
    this.destroyed$.complete();
  }
}
