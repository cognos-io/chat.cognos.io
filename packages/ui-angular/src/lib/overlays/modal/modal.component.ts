import { A11yModule } from '@angular/cdk/a11y';
import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  computed,
  effect,
  input,
  output,
} from '@angular/core';

import type { CognosIconName } from '@cognos/ui/icons';

import { CognosIconComponent } from '../../icon/icon.component';
import { CognosIconButtonComponent } from '../../primitives/icon-button/icon-button.component';

export type CognosModalTitleTone = 'default' | 'info' | 'success' | 'danger';

@Component({
  selector: 'cog-modal',
  standalone: true,
  imports: [A11yModule, CognosIconButtonComponent, CognosIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div class="cog-modal">
        <button
          aria-hidden="true"
          tabindex="-1"
          class="cog-modal__scrim"
          type="button"
          (click)="onClose()"
        ></button>

        <section
          [class]="modalClass()"
          [style.--_modal-width]="width() + 'px'"
          [attr.aria-labelledby]="titleId"
          aria-modal="true"
          cdkTrapFocus
          [cdkTrapFocusAutoCapture]="true"
          role="dialog"
        >
          <header class="cog-modal__header">
            <div class="cog-modal__header-content">
              <div class="cog-modal__title-wrap">
                @if (titleIcon()) {
                  <span [class]="titleIconClass()">
                    <cog-icon
                      [name]="titleIcon()!"
                      [size]="18"
                      [tone]="titleIconTone()"
                    />
                  </span>
                }

                <h2 [id]="titleId" class="cog-modal__title">{{ title() }}</h2>
              </div>
            </div>

            <cog-icon-button name="x" [title]="closeLabel()" (click)="onClose()" />
          </header>

          <div class="cog-modal__body">
            <ng-content />
          </div>

          @if (stickyFooter()) {
            <footer class="cog-modal__footer">
              <ng-content select="[cogModalFooter]" />
            </footer>
          }
        </section>
      </div>
    }
  `,
  styles: [
    `
      :host {
        display: contents;
      }

      .cog-modal {
        position: fixed;
        inset: 0;
        z-index: 50;
        display: grid;
        place-items: center;
        padding: var(--cog-space-300);
        /* The modal renders inline in the DOM (fixed, not portalled), so it
           inherits text styling from wherever the trigger sits. A trigger in a
           styled container — e.g. a redaction pill inside a truncated,
           white-space: nowrap, semibold document title — would otherwise leak
           that styling into the modal's prose (one-line overflow, bold copy).
           Reset the inherited text baseline so the modal reads the same
           regardless of launch context; descendants that set their own type
           (title, labels, buttons) are unaffected. */
        white-space: normal;
        font-weight: var(--cog-fw-regular);
        font-style: normal;
        letter-spacing: normal;
        text-transform: none;
        text-align: start;
      }

      .cog-modal__scrim {
        position: absolute;
        inset: 0;
        border: 0;
        background: var(--cog-scrim);
      }

      .cog-modal__panel {
        position: relative;
        z-index: 1;
        display: grid;
        width: min(100%, var(--_modal-width));
        /* Cap the panel to the centred area (viewport minus .cog-modal's
           padding) so a tall modal never overflows the screen. The body row is
           minmax(0, 1fr) and scrolls; the header/footer stay pinned. */
        max-height: 100%;
        grid-template-rows: auto minmax(0, 1fr);
        border: var(--cog-border-width) solid var(--cog-border);
        border-radius: var(--cog-radius-md);
        background: var(--cog-surface);
        box-shadow: var(--cog-shadow-overlay);
      }

      .cog-modal__panel--footer {
        grid-template-rows: auto minmax(0, 1fr) auto;
      }

      .cog-modal__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--cog-space-150);
        padding: var(--cog-space-200) var(--cog-space-200) var(--cog-space-150);
      }

      .cog-modal__header-content {
        min-width: 0;
        flex: 1;
      }

      .cog-modal__title-wrap {
        display: flex;
        min-width: 0;
        align-items: center;
        gap: var(--cog-space-150);
      }

      .cog-modal__title-icon {
        display: inline-flex;
        width: 36px;
        height: 36px;
        flex: none;
        align-items: center;
        justify-content: center;
        border-radius: var(--cog-radius-pill);

        &.cog-modal__title-icon--default {
          background: var(--cog-selected-bg);
        }

        &.cog-modal__title-icon--info {
          background: var(--cog-info-bg);
        }

        &.cog-modal__title-icon--success {
          background: var(--cog-success-bg);
        }

        &.cog-modal__title-icon--danger {
          background: var(--cog-loz-red-bg);
        }
      }

      .cog-modal__title {
        margin: 0;
        /* Defend against prose/markdown heading styles when the modal is
           rendered inside a .cog-prose container (e.g. a redaction pill injected
           into a rendered message): those add an h2 border + padding that would
           otherwise draw a stray rule under the title. */
        padding-bottom: 0;
        border-bottom: 0;
        color: var(--cog-text);
        font-size: var(--cog-fs-h-md);
        font-weight: var(--cog-fw-h-md);
        line-height: var(--cog-lh-h-md);
      }

      .cog-modal__body {
        /* The body is the grid's flexible row (minmax(0, 1fr)); let it scroll
           when the content is taller than the panel instead of clipping. */
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 0 var(--cog-space-200) var(--cog-space-200);
      }

      .cog-modal__footer {
        display: flex;
        justify-content: flex-end;
        gap: var(--cog-space-100);
        border-top: var(--cog-border-width) solid var(--cog-border);
        padding: var(--cog-space-150) var(--cog-space-200);
      }

      @media (max-width: 600px) {
        .cog-modal {
          align-items: end;
          padding: 0;
        }

        .cog-modal__panel {
          width: 100%;
          max-height: 94%;
          border-right: 0;
          border-bottom: 0;
          border-left: 0;
          border-radius: var(--cog-radius-lg) var(--cog-radius-lg) 0 0;
        }
      }
    `,
  ],
})
export class CognosModalComponent {
  private static nextTitleId = 0;

  readonly open = input(false);
  readonly title = input('');
  readonly closeLabel = input('');
  readonly titleIcon = input<CognosIconName | null>(null);
  readonly titleTone = input<CognosModalTitleTone>('default');
  readonly width = input(540);
  readonly stickyFooter = input(false);
  readonly close = output<void>();
  private previousFocus: HTMLElement | null = null;
  protected readonly titleId = `cog-modal-title-${++CognosModalComponent.nextTitleId}`;

  constructor() {
    effect(() => {
      if (this.open()) {
        this.previousFocus = globalThis.document?.activeElement as HTMLElement | null;
      } else if (this.previousFocus) {
        const el = this.previousFocus;
        this.previousFocus = null;
        el.focus?.();
      }
    });
  }

  protected readonly modalClass = computed(() => {
    const classes = ['cog-modal__panel'];

    if (this.stickyFooter()) {
      classes.push('cog-modal__panel--footer');
    }

    return classes.join(' ');
  });

  protected readonly titleIconClass = computed(
    () => `cog-modal__title-icon cog-modal__title-icon--${this.titleTone()}`,
  );

  protected readonly titleIconTone = computed(() => {
    switch (this.titleTone()) {
      case 'danger':
        return 'danger' as const;
      case 'info':
        return 'brand' as const;
      case 'success':
        return 'success' as const;
      default:
        return 'selected' as const;
    }
  });

  protected onClose(): void {
    this.close.emit();
  }

  @HostListener('document:keydown.escape')
  protected onEscapeKey(): void {
    if (!this.open()) {
      return;
    }

    this.onClose();
  }
}
