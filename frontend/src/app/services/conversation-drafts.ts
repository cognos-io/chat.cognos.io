import { DOCUMENT, Injectable, computed, effect, inject } from '@angular/core';

import { AuthService } from './auth.service';
import { VaultService } from './vault.service';

interface Draft {
  text: string;
  customRedactions: string[];
}

@Injectable({ providedIn: 'root' })
export class ConversationDrafts {
  private readonly _auth = inject(AuthService);
  private readonly _vault = inject(VaultService);
  private readonly _window = inject(DOCUMENT).defaultView;
  private readonly _owner = computed(() =>
    this._vault.isUnlocked() ? this._auth.user()?.['id'] : undefined,
  );

  // Replace the whole map on lock, logout or Account change. No browser storage.
  readonly session = computed(() => (this._owner() ? new Map<string, Draft>() : null));

  constructor() {
    // Keep observing the session while Settings is open and the form is gone.
    effect((onCleanup) => {
      const drafts = this.session();
      if (!drafts) return;
      const warn = (event: BeforeUnloadEvent) => {
        if (drafts.size) event.preventDefault();
      };
      this._window?.addEventListener('beforeunload', warn);
      onCleanup(() => {
        this._window?.removeEventListener('beforeunload', warn);
        drafts.clear();
      });
    });
  }
}
