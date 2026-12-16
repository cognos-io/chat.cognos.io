import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosIconComponent } from '@cognos/ui-angular';

import { UserPreferencesService } from '@app/services/user-preferences.service';

@Component({
  selector: 'app-message-options',
  imports: [CognosIconComponent, TranslocoModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="options" *transloco="let t">
      <ng-content />
      <label for="message-detection">
        <cog-icon name="shield-check" [size]="18" />
        <span>
          <span id="detection-label">{{ t('account.redaction.toggleLabel') }}</span>
          <small id="detection-scope">{{ t('chat.composer.detectionScope') }}</small>
        </span>
        <select
          #mode
          id="message-detection"
          aria-labelledby="detection-label"
          aria-describedby="detection-scope"
          (change)="changeMode(mode.value)"
        >
          @for (value of ['simple', 'better', 'off']; track value) {
            <option [value]="value" [selected]="preferences.redactionMode() === value">
              {{
                t(
                  value === 'simple'
                    ? 'chat.composer.simpleDetection'
                    : 'account.redaction.modes.' + value
                )
              }}
            </option>
          }
        </select>
      </label>
      @if (!preferences.redactionEnabled()) {
        <p role="status">{{ t('account.redaction.disabledNote') }}</p>
      }
    </div>
  `,
  styles: `
    .options {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--cog-space-100);
      padding-bottom: env(safe-area-inset-bottom);
    }
    label {
      display: flex;
      align-items: center;
      gap: var(--cog-space-100);
      padding: var(--cog-space-150);
      border-top: var(--cog-border-width) solid var(--cog-border);
      font-size: var(--cog-fs-body);
      font-weight: var(--cog-fw-semibold);
    }
    select {
      color: var(--cog-text);
      background: var(--cog-input-bg);
      margin-inline-start: auto;
      max-width: 52%;
      border: var(--cog-border-width) solid var(--cog-border);
      border-radius: var(--cog-radius-md);
      min-height: 44px;
      font: inherit;
      padding-inline: var(--cog-space-075);
    }
    @media (max-width: 600px) {
      label {
        flex-wrap: wrap;
      }
      label span {
        flex: 1;
      }
      select {
        width: 100%;
        max-width: none;
      }
    }
    small {
      display: block;
      font-weight: var(--cog-fw-regular);
      color: var(--cog-text-subtle);
      font-size: var(--cog-fs-body-sm);
    }
    p {
      color: var(--cog-warning-text);
      font-size: var(--cog-fs-body-sm);
      margin: 0 var(--cog-space-150);
    }
  `,
})
export class MessageOptions {
  protected readonly preferences = inject(UserPreferencesService);
  protected changeMode(mode: string) {
    if (mode === 'simple' || mode === 'better' || mode === 'off') {
      this.preferences.setRedactionMode(mode);
    }
  }
}
