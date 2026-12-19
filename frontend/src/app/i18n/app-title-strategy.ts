import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import {
  ActivatedRouteSnapshot,
  RouterStateSnapshot,
  TitleStrategy,
} from '@angular/router';

import { Subscription } from 'rxjs';

import { TranslocoService } from '@jsverse/transloco';

@Injectable()
export class AppTitleStrategy extends TitleStrategy {
  private readonly _title = inject(Title);
  private readonly _transloco = inject(TranslocoService);
  private _sub?: Subscription;

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this._sub?.unsubscribe();

    const titleKey = this._findTitleKey(snapshot.root);
    if (!titleKey) {
      this._title.setTitle('Cognos');
      return;
    }

    this._sub = this._transloco.selectTranslate(titleKey).subscribe((translated) => {
      this._title.setTitle(`${translated} - Cognos`);
    });
  }

  private _findTitleKey(route: ActivatedRouteSnapshot): string | undefined {
    let current: ActivatedRouteSnapshot | null = route;
    let key: string | undefined;
    while (current) {
      const candidate = current.data['titleKey'];
      if (typeof candidate === 'string' && candidate.length > 0) {
        key = candidate;
      }
      current = current.firstChild;
    }
    return key;
  }
}
