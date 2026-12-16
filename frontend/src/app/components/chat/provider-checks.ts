import { Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';

import { interval } from 'rxjs';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import { Verification } from '@app/interfaces/model';

import { environment } from '@environments/environment';

@Component({
  imports: [TranslocoModule],
  selector: 'app-provider-checks',
  styles: `
    :host {
      display: block;
      margin-block: var(--cog-space-100);
      font-size: var(--cog-fs-body-sm);
      line-height: var(--cog-lh-body);
    }
    summary {
      cursor: pointer;
      font-weight: var(--cog-fw-semibold);
      padding-block: var(--cog-space-100);
    }
    summary:focus-visible,
    a:focus-visible {
      outline: var(--cog-border-width-strong) solid var(--cog-brand);
      outline-offset: var(--cog-space-025);
    }
    .warning {
      color: var(--cog-warning-text);
    }
    dl {
      margin: 0;
    }
    div {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: var(--cog-space-050);
      padding-block: var(--cog-space-050);
    }
    dd {
      margin: 0;
      font-weight: var(--cog-fw-semibold);
    }
    p {
      margin: var(--cog-space-100) 0;
    }
    a {
      color: var(--cog-link);
      text-decoration: underline;
    }
  `,
  template: `<ng-container *transloco="let t">
    <details>
      <summary [class.warning]="state()?.status === 'warning'">
        {{ t('checks.' + (state()?.status || 'unknown')) }}
      </summary>
      <dl>
        @for (field of fields; track field) {
          <div>
            <dt>{{ t('checks.' + field) }}</dt>
            <dd>
              {{
                t(
                  'checks.' +
                    (state()?.[field] === 'no'
                      ? field + 'Off'
                      : state()?.[field] === 'yes'
                        ? field + 'On'
                        : 'missing')
                )
              }}
            </dd>
          </div>
        }
        <div>
          <dt>{{ t('checks.api') }}</dt>
          <dd>{{ date(state()?.checked_at) || t('checks.missing') }}</dd>
        </div>
        <div>
          <dt>{{ t('checks.review') }}</dt>
          <dd>{{ date(state()?.reviewed_at) || t('checks.missing') }}</dd>
        </div>
      </dl>
      <p>{{ t('checks.limit') }}</p>
      <a [href]="link()" target="_blank" rel="noopener noreferrer"
        >{{ t('checks.title') }} ↗</a
      >
    </details></ng-container
  >`,
})
export class ProviderChecks {
  readonly evidence = input<Verification>();
  readonly historical = input(false);
  private readonly lang = inject(TranslocoService);
  private readonly tick = toSignal(interval(30000));
  protected readonly fields = ['logging', 'retention', 'training'] as const;
  protected readonly state = computed(() => {
    this.tick();
    const data = this.evidence();
    if (this.historical() || Date.parse(data?.expires_at ?? '') > Date.now())
      return data;
    return undefined;
  });
  protected date(value?: string) {
    return value && Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleString(
          this.lang.getActiveLang() === 'en' ? 'en-GB' : this.lang.getActiveLang(),
          {
            dateStyle: 'medium',
            timeStyle: 'short',
          },
        )
      : '';
  }
  protected link() {
    const lang = this.lang.getActiveLang();
    return environment.marketingBaseUrl + (lang === 'en' ? '' : '/' + lang) + '/trust';
  }
}
