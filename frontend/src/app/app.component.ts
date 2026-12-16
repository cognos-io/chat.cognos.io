import { CommonModule } from '@angular/common';
import { Component, DOCUMENT, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosToastHostComponent } from '@cognos/ui-angular';

import { AuthService } from './services/auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, CognosToastHostComponent, TranslocoModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent {
  title = 'frontend';

  private readonly _document = inject(DOCUMENT);

  focusMessage(event: Event): void {
    event.preventDefault();
    this._document.getElementById('message-form')?.focus();
  }

  public auth = inject(AuthService);
}
