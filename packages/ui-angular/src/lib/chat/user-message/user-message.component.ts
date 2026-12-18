import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { CognosIconComponent } from '../../icon/icon.component';

@Component({
  selector: 'cog-user-message',
  standalone: true,
  imports: [CognosIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="cog-user-message">
      <div class="cog-user-message__bubble">
        <div class="cog-user-message__body cog-prose">
          <ng-content />
        </div>
      </div>

      @if (meta() || securing() || branchCount() > 1) {
        <footer class="cog-user-message__meta">
          @if (securing()) {
            <span class="cog-user-message__loader" aria-hidden="true">
              <span></span><span></span><span></span>
            </span>
            <span>{{ securingLabel() }}</span>
          } @else {
            @if (branchCount() > 1) {
              <span
                class="cog-user-message__branch"
                [title]="branchCount() + ' ' + versionsTitle()"
              >
                <cog-icon name="git-branch" [size]="12" tone="text-subtlest" />
                {{ branchCount() }}
              </span>
            }
            @if (meta()) {
              @if (encrypted()) {
                <cog-icon name="lock" [size]="12" tone="text-subtlest" />
              }
              <span>{{ meta() }}</span>
              <ng-content select="[cogMessageInfo]" />
            }
          }
        </footer>
      }

      <div class="cog-user-message__actions">
        <ng-content select="[cogMessageActions]" />
      </div>
    </article>
  `,
  styles: [
    `
      :host {
        display: block;
      }

      .cog-user-message {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
      }

      .cog-user-message__bubble {
        display: grid;
        max-width: min(88%, 740px);
        gap: var(--cog-space-100);
        border-radius: var(--cog-radius-lg) var(--cog-radius-lg) var(--cog-radius-xs)
          var(--cog-radius-lg);
        background: var(--cog-surface-sunken);
        padding: var(--cog-space-200);
        color: var(--cog-text);
      }

      .cog-user-message__body {
        font-size: var(--cog-fs-h-sm);
        line-height: var(--cog-lh-body-lg);
      }

      .cog-user-message__actions {
        display: flex;
        justify-content: flex-end;
        margin-top: var(--cog-space-050);
      }

      .cog-user-message__actions:empty {
        display: none;
      }

      @media (hover: hover) and (pointer: fine) and (not (any-pointer: coarse)) {
        .cog-user-message:not(:hover):not(:focus-within):not(
            :has([aria-expanded='true'], cog-branch-switcher)
          )
          .cog-user-message__actions {
          opacity: 0;
          pointer-events: none;
        }
      }

      .cog-user-message__meta {
        display: inline-flex;
        align-items: center;
        justify-content: flex-end;
        gap: var(--cog-space-050);
        margin-top: var(--cog-space-100);
        padding-inline-end: var(--cog-space-025);
        color: var(--cog-text-subtlest);
        font-size: var(--cog-fs-caption);
        line-height: var(--cog-lh-caption);
      }

      .cog-user-message__branch {
        display: inline-flex;
        align-items: center;
        gap: var(--cog-space-025);
        margin-inline-end: var(--cog-space-050);
        font-variant-numeric: tabular-nums;
      }

      .cog-user-message__loader {
        display: inline-flex;
        gap: var(--cog-space-025);
      }

      .cog-user-message__loader span {
        width: 4px;
        height: 4px;
        border-radius: var(--cog-radius-pill);
        background: currentColor;
        animation: cog-user-message-blink 1s infinite;
      }

      .cog-user-message__loader span:nth-child(2) {
        animation-delay: 120ms;
      }

      .cog-user-message__loader span:nth-child(3) {
        animation-delay: 240ms;
      }

      @media (prefers-reduced-motion: reduce) {
        .cog-user-message__loader span {
          animation: none;
          opacity: 0.7;
        }
      }

      @keyframes cog-user-message-blink {
        0%,
        80%,
        100% {
          opacity: 0.3;
        }

        40% {
          opacity: 1;
        }
      }
    `,
  ],
})
export class CognosUserMessageComponent {
  readonly encrypted = input(true);
  readonly meta = input('');
  readonly securing = input(false);
  readonly securingLabel = input('Securing…');
  readonly versionsTitle = input('versions');
  // Number of direct replies/versions when this message is a branch point.
  // Renders a quiet `⑂ N` tick when greater than 1.
  readonly branchCount = input(0);
}
