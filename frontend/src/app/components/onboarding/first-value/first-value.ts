import { Component, inject, input } from '@angular/core';

import { TranslocoModule } from '@jsverse/transloco';

import { CognosIconComponent } from '@cognos/ui-angular';

import { AttachmentProcessingService } from '@app/attachments/attachment-processing.service';
import { Model } from '@app/interfaces/model';
import {
  FirstValueJourney,
  FirstValueStarter,
} from '@app/services/first-value-journey';

@Component({
  selector: 'app-first-value',
  imports: [CognosIconComponent, TranslocoModule],
  templateUrl: './first-value.html',
  styleUrl: './first-value.css',
})
export class FirstValue {
  readonly model = input<Model>();
  readonly journey = inject(FirstValueJourney);
  protected readonly files = inject(AttachmentProcessingService).attachments;
  readonly icons = { think: 'message-square', draft: 'pencil', plan: 'list' } as const;
  readonly starters: readonly FirstValueStarter[] = ['think', 'draft', 'plan'];

  choose(starter: FirstValueStarter): void {
    this.journey.selectStarter(starter);
  }
}
