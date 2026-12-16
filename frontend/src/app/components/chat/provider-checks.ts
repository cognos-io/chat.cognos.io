import { Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';

import { interval } from 'rxjs';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import { CognosButtonComponent } from '@cognos/ui-angular';
import {
  type Route,
  assess,
  downloadStatement,
  fields,
  sources,
} from '@cognos/ui/processing';

import { Processor, Verification } from '@app/interfaces/model';

import { environment } from '@environments/environment';

@Component({
  imports: [TranslocoModule, CognosButtonComponent],
  selector: 'app-provider-checks',
  styles: `
    :host {
      display: block;
      overflow-wrap: anywhere;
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
    section {
      padding-block: var(--cog-space-100);
      border-top: var(--cog-border-width) solid var(--cog-border);
    }
    section p {
      margin: var(--cog-space-050) 0;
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
      <summary [class.warning]="result().warning">
        {{ t('evidence.' + result().level) }}
        @if (result().warning) {
          · {{ t('checks.warning') }}
        }
      </summary>
      @if (recordedAt() !== undefined) {
        <b>{{ t('evidence.history') }}</b>
      }
      @if (!result().warning) {
        <p>{{ t('evidence.' + result().reason) }}</p>
      }
      @if (processors()?.length) {
        @for (review of result().reviews; track $index) {
          @let p = review.party;
          <section>
            @if (known(p.policy)) {
              <a
                [href]="link() + '#' + p.policy"
                target="_blank"
                rel="noopener noreferrer"
                >{{ p.name }} ↗</a
              >
              <p>{{ t('processing.' + p.policy) }}</p>
            } @else {
              <b>{{ p.name || t('processing.unknownHost') }}</b>
            }
            <div>
              <span>{{ t('processing.contract') }}</span>
              <b>{{
                review.contract
                  ? t('processing.reviewed') + ' · ' + date(review.reviewed)
                  : t('checks.missing')
              }}</b>
            </div>
            @if (review.policy) {
              <p>{{ t('evidence.policyReview') }} · {{ date(review.reviewed) }}</p>
            }
          </section>
        }
        <p>{{ t('processing.scope') }}</p>
      }
      @if (evidence()) {
        <dl>
          @for (field of fields; track field) {
            <div>
              <dt>{{ t('checks.' + field) }}</dt>
              <dd>
                {{
                  t(
                    'checks.' +
                      (result().v?.[field] === 'no'
                        ? field + 'Off'
                        : result().v?.[field] === 'yes'
                          ? field + 'On'
                          : 'missing')
                  )
                }}
              </dd>
            </div>
          }
          <div>
            <dt>{{ t('checks.api') }}</dt>
            <dd>{{ date(result().v?.checked_at) || t('checks.missing') }}</dd>
          </div>
          <div>
            <dt>{{ t('checks.review') }}</dt>
            <dd>{{ date(result().v?.reviewed_at) || t('checks.missing') }}</dd>
          </div>
        </dl>
      }
      <p>{{ t('checks.limit') }}</p>
      <cog-button type="button" appearance="subtle" (click)="download()">{{
        t('evidence.download')
      }}</cog-button>
      <br />
      <a [href]="link()" target="_blank" rel="noopener noreferrer"
        >{{ t('checks.title') }} ↗</a
      >
    </details></ng-container
  >`,
})
export class ProviderChecks {
  readonly processors = input<Processor[]>();
  readonly evidence = input<Verification>();
  readonly recordedAt = input<number>();
  readonly extras = input(false);
  readonly name = input.required<string>();
  readonly provider = input.required<string>();
  readonly host = input<string>();
  readonly region = input<string>();
  private readonly lang = inject(TranslocoService);
  private readonly tick = toSignal(interval(15000));
  protected readonly fields = fields;
  protected known(id: string) {
    return Object.hasOwn(sources, id);
  }
  private readonly route = computed<Route>(() => ({
    name: this.name(),
    provider: this.provider(),
    host: this.host(),
    region: this.region(),
    processors: this.processors(),
    verification: this.evidence(),
    recordedAt: this.recordedAt(),
    extras: this.extras(),
  }));
  protected readonly result = computed(() => {
    this.tick();
    return assess(this.route());
  });
  protected download() {
    downloadStatement(this.route(), this.lang.getActiveLang(), (key) =>
      this.lang.translate(key),
    );
  }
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
