import { A11yModule } from '@angular/cdk/a11y';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  afterNextRender,
  input,
  output,
  viewChild,
} from '@angular/core';

import { CognosIconComponent } from '../../icon/icon.component';
import { CognosLozengeComponent } from '../../primitives/lozenge/lozenge.component';

@Component({
  selector: 'cog-lightbox',
  standalone: true,
  imports: [A11yModule, CognosIconComponent, CognosLozengeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events -->
    <div
      class="cog-lightbox"
      role="dialog"
      aria-modal="true"
      [attr.aria-label]="name()"
      cdkTrapFocus
      [cdkTrapFocusAutoCapture]="true"
      (click)="close.emit()"
    >
      <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events,@angular-eslint/template/interactive-supports-focus -->
      <div class="cog-lightbox__header" (click)="$event.stopPropagation()">
        <div class="cog-lightbox__title-wrap">
          <cog-icon name="image" [size]="16" tone="current" />
          <span class="cog-lightbox__title">{{ name() }}</span>
          <cog-lozenge tone="green">{{ encryptedLabel() }}</cog-lozenge>
        </div>

        <div class="cog-lightbox__actions">
          <button
            class="cog-lightbox__action"
            type="button"
            [title]="downloadLabel()"
            [attr.aria-label]="downloadLabel()"
            (click)="download.emit()"
          >
            <cog-icon name="download" [size]="17" tone="current" />
          </button>
          <button
            #closeButton
            class="cog-lightbox__action"
            type="button"
            [title]="closeLabel()"
            [attr.aria-label]="closeLabel()"
            (click)="close.emit()"
          >
            <cog-icon name="x" [size]="17" tone="current" />
          </button>
        </div>
      </div>

      <div class="cog-lightbox__body">
        <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events,@angular-eslint/template/interactive-supports-focus -->
        <img
          class="cog-lightbox__image"
          [src]="src()"
          [alt]="name()"
          (click)="$event.stopPropagation()"
        />
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        position: fixed;
        inset: 0;
        z-index: 300;
      }

      .cog-lightbox {
        display: flex;
        height: 100%;
        flex-direction: column;
        background: color-mix(in srgb, var(--cog-shell-ink) 82%, transparent);
      }

      .cog-lightbox__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--cog-space-150);
        padding: var(--cog-space-200) var(--cog-space-250);
        color: var(--cog-shell-white);
      }

      .cog-lightbox__title-wrap {
        display: flex;
        min-width: 0;
        align-items: center;
        gap: var(--cog-space-150);
      }

      .cog-lightbox__title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: var(--cog-fs-body);
        font-weight: var(--cog-fw-medium);
        line-height: var(--cog-lh-body);
      }

      .cog-lightbox__actions {
        display: flex;
        align-items: center;
        gap: var(--cog-space-100);
      }

      .cog-lightbox__action {
        display: inline-flex;
        width: 34px;
        height: 34px;
        align-items: center;
        justify-content: center;
        border: 0;
        border-radius: var(--cog-radius-sm);
        background: color-mix(in srgb, var(--cog-shell-white) 6%, transparent);
        color: var(--cog-shell-white);
        cursor: pointer;

        &:hover {
          background: color-mix(in srgb, var(--cog-shell-white) 16%, transparent);
        }

        &:focus-visible {
          outline: var(--cog-border-width-strong) solid var(--cog-shell-white);
          outline-offset: var(--cog-border-width-strong);
        }
      }

      .cog-lightbox__body {
        display: flex;
        min-height: 0;
        flex: 1;
        align-items: center;
        justify-content: center;
        padding: 0 var(--cog-space-300) var(--cog-space-400);
      }

      .cog-lightbox__image {
        max-width: 92%;
        max-height: 100%;
        border-radius: var(--cog-radius-md);
        box-shadow: var(--cog-shadow-overlay);
      }
    `,
  ],
})
export class CognosLightboxComponent implements OnDestroy {
  private readonly closeButton =
    viewChild<ElementRef<HTMLButtonElement>>('closeButton');
  private readonly previousFocus = globalThis.document
    ?.activeElement as HTMLElement | null;

  readonly src = input('');
  readonly name = input('image.png');
  // Visible labels default to English; consumers pass localised strings.
  readonly encryptedLabel = input('Encrypted');
  readonly downloadLabel = input('Download');
  readonly closeLabel = input('Close');
  readonly close = output<void>();
  readonly download = output<void>();

  constructor() {
    afterNextRender(() => this.closeButton()?.nativeElement.focus());
  }

  @HostListener('window:keydown.escape')
  protected onEscape(): void {
    this.close.emit();
  }

  ngOnDestroy(): void {
    this.previousFocus?.focus?.();
  }
}
