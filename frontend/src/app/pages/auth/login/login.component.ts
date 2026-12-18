import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { EMPTY, catchError } from 'rxjs';

import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { filterNil } from 'ngxtension/filter-nil';

import { CognosAuthPageComponent, CognosButtonComponent } from '@cognos/ui-angular';

import { CognosLogoComponent } from '@app/components/cognos-logo/cognos-logo.component';
import { GoogleIconComponent } from '@app/components/google-icon/google-icon.component';
import { LoadingIndicatorComponent } from '@app/components/loading-indicator/loading-indicator.component';
import { ErrorService } from '@app/services/error.service';
import { planTargetUrl, safeInternalUrl } from '@app/utils/safe-redirect';

import { AuthService } from '@services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    CognosAuthPageComponent,
    ReactiveFormsModule,
    RouterLink,
    TranslocoModule,
    CognosButtonComponent,
    CognosLogoComponent,
    GoogleIconComponent,
    LoadingIndicatorComponent,
  ],
  template: `
    <cog-auth-page>
      <ng-container *transloco="let t">
        <app-cognos-logo class="auth-page__logo"></app-cognos-logo>
        <h1 class="auth-page__title">{{ t('auth.login.title') }}</h1>
        <p class="auth-page__lead">{{ t('auth.login.lead') }}</p>

        @if (authService.status() === 'mfa_required') {
          <form
            class="auth-page__form"
            [formGroup]="mfaForm"
            (ngSubmit)="onSubmitMfa()"
          >
            <p class="auth-page__lead">
              {{
                mfaMode() === 'totp'
                  ? t('auth.mfa.totpPrompt')
                  : t('auth.mfa.recoveryPrompt')
              }}
            </p>

            <label class="auth-page__field" for="mfa-code">
              <span class="auth-page__label">
                {{
                  mfaMode() === 'totp'
                    ? t('auth.mfa.codeLabel')
                    : t('auth.mfa.recoveryLabel')
                }}
              </span>
              <input
                id="mfa-code"
                class="auth-page__input"
                formControlName="code"
                [attr.inputmode]="mfaMode() === 'totp' ? 'numeric' : 'text'"
                autocomplete="one-time-code"
                [placeholder]="mfaMode() === 'totp' ? '123456' : 'XXXXX-XXXXX'"
              />
            </label>

            <label class="auth-page__remember">
              <input type="checkbox" formControlName="rememberDevice" />
              <span>{{ t('auth.mfa.rememberDevice') }}</span>
            </label>

            <cog-button
              appearance="primary"
              [fullWidth]="true"
              size="lg"
              type="submit"
              [disabled]="mfaSubmitting() || mfaForm.invalid"
            >
              @if (mfaSubmitting()) {
                <span class="auth-page__loading-copy">
                  <app-loading-indicator></app-loading-indicator>
                  {{ t('auth.mfa.verifying') }}
                </span>
              } @else {
                {{ t('auth.mfa.verify') }}
              }
            </cog-button>

            @if (mfaError()) {
              <p #mfaErrorAlert class="auth-page__hint" role="alert" tabindex="-1">
                {{ mfaError() }}
              </p>
            }

            <p class="auth-page__switch">
              <button
                type="button"
                class="auth-page__link-button"
                (click)="toggleMode()"
              >
                {{
                  mfaMode() === 'totp'
                    ? t('auth.mfa.useRecovery')
                    : t('auth.mfa.useApp')
                }}
              </button>
            </p>
            <p class="auth-page__switch">
              <button
                type="button"
                class="auth-page__link-button"
                (click)="backToLogin()"
              >
                {{ t('auth.mfa.back') }}
              </button>
            </p>
          </form>
        } @else {
          @if (authService.googleAvailable()) {
            <cog-button
              appearance="default"
              [fullWidth]="true"
              size="lg"
              type="button"
              [disabled]="authService.googleBusy()"
              (click)="onGoogleClick()"
            >
              @if (authService.googleBusy()) {
                <span class="auth-page__loading-copy">
                  <app-loading-indicator></app-loading-indicator>
                  {{ t('auth.google.connecting') }}
                </span>
              } @else {
                <app-google-icon />
                {{ t('auth.google.continue') }}
              }
            </cog-button>

            @if (authService.oauthError()) {
              <p #oauthErrorAlert class="auth-page__hint" role="alert" tabindex="-1">
                {{
                  authService.oauthError() === 'accountExists'
                    ? t('auth.google.accountExists')
                    : t('auth.google.error')
                }}
              </p>
            }

            <p class="auth-page__divider">{{ t('common.or') }}</p>
          }

          <form class="auth-page__form" [formGroup]="loginForm" (ngSubmit)="onSubmit()">
            <label class="auth-page__field" for="email">
              <span class="auth-page__label">{{ t('common.email') }}</span>
              <input
                id="email"
                class="auth-page__input"
                formControlName="email"
                type="email"
                autocomplete="email"
                [placeholder]="t('common.emailPlaceholder')"
              />
            </label>

            <label class="auth-page__field" for="password">
              <span class="auth-page__label">{{ t('common.password') }}</span>
              <input
                id="password"
                class="auth-page__input"
                formControlName="password"
                type="password"
                autocomplete="current-password"
                [placeholder]="t('common.passwordPlaceholder')"
              />
            </label>

            <cog-button
              appearance="primary"
              [fullWidth]="true"
              size="lg"
              type="submit"
              [disabled]="loading() || loginForm.invalid"
            >
              @if (loading()) {
                <span class="auth-page__loading-copy">
                  <app-loading-indicator></app-loading-indicator>
                  {{ t('auth.login.signingIn') }}
                </span>
              } @else {
                {{ t('auth.login.submit') }}
              }
            </cog-button>
          </form>

          @if (authService.status() === 'error') {
            <p #submitError class="auth-page__hint" role="alert" tabindex="-1">
              {{ t('auth.login.error') }}
            </p>
          }

          <p class="auth-page__switch">
            <a routerLink="/auth/forgot-password">{{ t('auth.login.forgot') }}</a>
          </p>
          <p class="auth-page__switch">
            {{ t('auth.login.needAccount') }}
            <!-- Keep the ?next deep-link target when switching to sign-up. -->
            <a routerLink="/auth/register" queryParamsHandling="preserve">{{
              t('auth.login.register')
            }}</a>
          </p>
        }

        <p class="auth-page__legal">
          {{ t('auth.login.legalPrefix') }}
          <a [href]="legalUrl('terms')" rel="noopener noreferrer" target="_blank">{{
            t('common.terms')
          }}</a>
          {{ t('common.and') }}
          <a [href]="legalUrl('privacy')" rel="noopener noreferrer" target="_blank">{{
            t('common.privacyPolicy')
          }}</a>.
        </p>
      </ng-container>
    </cog-auth-page>
  `,
})
export class LoginComponent {
  readonly authService: AuthService = inject(AuthService);
  private readonly _errorService: ErrorService = inject(ErrorService);
  private readonly _fb = inject(FormBuilder);
  private readonly _router: Router = inject(Router);
  private readonly _route = inject(ActivatedRoute);
  private readonly _transloco = inject(TranslocoService);
  private readonly _destroyRef = inject(DestroyRef);
  private readonly _submitError = viewChild<ElementRef<HTMLElement>>('submitError');
  private readonly _mfaErrorAlert = viewChild<ElementRef<HTMLElement>>('mfaErrorAlert');
  private readonly _oauthErrorAlert =
    viewChild<ElementRef<HTMLElement>>('oauthErrorAlert');

  readonly loginForm = this._fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  readonly mfaForm = this._fb.nonNullable.group({
    code: ['', [Validators.required]],
    rememberDevice: [false],
  });

  readonly mfaMode = signal<'totp' | 'recovery'>('totp');
  readonly mfaSubmitting = signal(false);
  readonly mfaError = signal('');

  loading = computed(() => this.authService.status() === 'authenticating');

  constructor() {
    // Move focus to the live region when password sign-in fails so assistive
    // tech announces the actionable error (same pattern as register / forgot).
    effect(() => {
      if (this.authService.status() !== 'error') {
        return;
      }
      setTimeout(() => this._submitError()?.nativeElement.focus());
    });

    effect(() => {
      if (!this.authService.oauthError()) {
        return;
      }
      setTimeout(() => this._oauthErrorAlert()?.nativeElement.focus());
    });

    this.authService.user$
      .pipe(
        catchError(() => {
          this._errorService.alert(this._transloco.translate('errors.fetchUser'));
          return EMPTY;
        }),
        takeUntilDestroyed(),
        filterNil(),
      )
      .subscribe((user) => {
        if (user) {
          // Return to the guarded URL the user originally asked for (set by
          // authGuard as ?next=…, e.g. an /invite?token=… deep link). Only
          // app-internal targets are honoured — anything else falls back to
          // the home page so `next` can never redirect off-site.
          const query = this._route.snapshot.queryParamMap;
          this._router.navigateByUrl(
            safeInternalUrl(query.get('next')) ??
              planTargetUrl(query.get('plan'), query.get('interval')) ??
              '/',
          );
        }
      });
  }

  onSubmit() {
    if (this.loginForm.invalid || this.loading()) {
      return;
    }

    this.authService.login$.next(this.loginForm.getRawValue());
  }

  // Must stay a plain (non-async) method called directly from the (click)
  // binding: PocketBase opens the OAuth popup synchronously inside
  // authWithOAuth2, and Safari blocks popups opened outside that gesture.
  onGoogleClick(): void {
    if (this.authService.googleBusy()) {
      return;
    }

    this.authService
      .loginWithGoogle(undefined, this.loginForm.controls.email.value)
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        // Success navigates via the user$ subscription above; failure is
        // surfaced through authService.oauthError().
        error: () => undefined,
      });
  }

  onSubmitMfa() {
    if (this.mfaForm.invalid || this.mfaSubmitting()) {
      return;
    }

    this.mfaError.set('');
    this.mfaSubmitting.set(true);

    const { code, rememberDevice } = this.mfaForm.getRawValue();
    this.authService
      .completeMfa(this.mfaMode(), code.trim(), rememberDevice)
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe({
        // Success navigates via the user$ subscription above.
        error: () => {
          this.mfaSubmitting.set(false);
          this.mfaError.set(this._transloco.translate('auth.mfa.invalid'));
          this.mfaForm.controls.code.reset('');
          setTimeout(() => this._mfaErrorAlert()?.nativeElement.focus());
        },
        complete: () => this.mfaSubmitting.set(false),
      });
  }

  toggleMode() {
    this.mfaMode.update((mode) => (mode === 'totp' ? 'recovery' : 'totp'));
    this.mfaError.set('');
    this.mfaForm.controls.code.reset('');
  }

  backToLogin() {
    this.mfaError.set('');
    this.mfaForm.reset({ code: '', rememberDevice: false });
    this.loginForm.controls.password.reset('');
    this.authService.resetMfaChallenge();
  }

  legalUrl(page: 'terms' | 'privacy'): string {
    const language = this._transloco.getActiveLang();
    const prefix = language && language !== 'en' ? `/${language}` : '';
    return `https://cognos.io${prefix}/${page}`;
  }
}
