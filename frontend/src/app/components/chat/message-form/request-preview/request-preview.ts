import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';

import { interval } from 'rxjs';

import { TranslocoModule } from '@jsverse/transloco';

import {
  CognosButtonComponent,
  CognosDialogActionsComponent,
  CognosDialogSurfaceComponent,
  CognosIconComponent,
} from '@cognos/ui-angular';

import {
  REDACTION_TYPES,
  TOKEN_RE,
  detectSensitiveText,
  tokenTypeCode,
} from '@app/redaction';
import {
  MessageRequest,
  MessageService,
  ReviewAction,
} from '@app/services/message.service';
import { ModelService } from '@app/services/model.service';

import { ProviderChecks } from '../../provider-checks';

const tokenLabels = new Map(REDACTION_TYPES.map((type) => [tokenTypeCode(type), type]));
const splitTokens = new RegExp('(' + TOKEN_RE.source + ')', 'g');

@Component({
  selector: 'app-request-preview',
  host: { '[class.compact]': 'compact()' },
  imports: [
    ProviderChecks,
    CognosDialogSurfaceComponent,
    CognosDialogActionsComponent,
    CognosButtonComponent,
    CognosIconComponent,
    TranslocoModule,
  ],
  templateUrl: './request-preview.html',
  styleUrl: './request-preview.css',
})
export class RequestPreview implements OnDestroy {
  readonly compact = input(false);

  readonly redactionEnabled = input.required<boolean>();
  readonly disabled = input.required<boolean>();
  readonly compose = input.required<() => MessageRequest>();
  readonly approved = output<MessageRequest>();
  protected readonly service = inject(MessageService);
  private readonly models = inject(ModelService);
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('previewDialog');
  protected readonly prepared = signal<MessageRequest | null>(null);
  protected readonly failed = signal(false);
  protected readonly changed = signal(false);
  protected readonly only = signal(false);
  protected readonly action = signal<ReviewAction | undefined>(undefined);
  protected readonly payload = computed(() => this.prepared()?.reviewed?.payload);
  protected readonly earlier = computed(
    () => (this.payload()?.messages.length ?? 0) - (this.prepared()?.content ? 1 : 0),
  );
  protected readonly model = computed(
    () =>
      this.models.getModel(this.payload()?.modelId ?? '') ??
      this.models.selectedModel(),
  );
  private readonly clock = toSignal(interval(30000));
  protected readonly risk = computed(() => {
    this.clock();
    if (!this.payload()) return '';
    if (this.contractBlocked()) return 'stop';
    if (this.model().providerId !== 'requesty') return '';
    const v = this.model().verification;
    if (!v || !(Date.parse(v.expires_at ?? '') > Date.now()) || v.status === 'unknown')
      return 'stop';
    return v.status === 'warning' ? 'warning' : '';
  });
  private readonly contractBlocked = computed(() => {
    this.clock();
    const m = this.model();
    return (
      !!m.contractRequired &&
      (!m.isEligible ||
        !m.processors?.length ||
        m.processors.some((p) => !(Date.parse(p.expires_at ?? '') > Date.now())))
    );
  });
  protected readonly blocked = computed(
    () =>
      this.contractBlocked() ||
      (!!this.risk() &&
        !!(this.model().verification?.strict || this.model().contractRequired)),
  );
  protected readonly alternatives = computed(() => {
    this.clock();
    if (
      !this.risk() ||
      this.action() ||
      this.prepared()?.imageGeneration ||
      this.payload()?.webSearch ||
      this.payload()?.attachmentContexts?.length
    )
      return [];
    return this.models
      .visibleTextModels()
      .filter(
        (m) =>
          m.verification?.status === 'checked' &&
          Date.parse(m.verification.expires_at ?? '') > Date.now(),
      );
  });
  protected changeModel(id: string) {
    if (!this.alternatives().some((m) => m.id === id)) return;
    this.models.selectModel(id);
    this.changed.set(true);
    void this.refresh(this.only());
  }
  protected readonly turns = computed(
    () =>
      this.payload()?.messages.map((turn) => ({
        ...turn,
        parts: turn.content.split(splitTokens).map((part, index) => ({
          text: part,
          label: index % 2 ? (tokenLabels.get(part.split('_')[1]) ?? null) : null,
        })),
      })) ?? [],
  );
  protected readonly hasCodes = computed(() =>
    this.turns().some((turn) => turn.parts.some((part) => part.label)),
  );
  protected readonly suggestion = computed(() => {
    const p = this.payload();
    if (!p) return { contacts: [], amounts: [] };
    const texts = [
      ...p.messages.map((m) => m.content),
      p.contextSummary ?? '',
      ...(p.attachmentContexts ?? []).map((f) => f.textContext ?? ''),
    ];
    const contacts = new Set<string>(),
      amounts = new Set<string>();
    for (const text of texts) {
      for (const c of detectSensitiveText(text))
        if (c.type === 'email' || c.type === 'phone') contacts.add(c.value);
      for (const [value] of text.matchAll(
        /(?:[£€$]|\b(?:CHF|EUR|USD|GBP))\s?\d(?:[\d'’.,\u00a0 ]*\d)?|\b\d{1,16}(?:['’.,\u00a0 ]\d{3})*(?:[.,]\d{1,2})?\s?(?:[€£$]|CHF\b|EUR\b|USD\b|GBP\b)/gu,
      ))
        amounts.add(value);
    }
    return { contacts: [...contacts], amounts: [...amounts].slice(0, 5) };
  });
  protected readonly hidden = signal<string[]>([]);
  protected readonly warnVisible = computed(
    () => !!this.prepared()?.redactionDeselected?.length && this.redactionEnabled(),
  );
  private sourceVersion?: ReturnType<MessageService['reviewVersion']>;
  private source?: MessageRequest;
  private revision = 0;
  constructor() {
    this.service.reviewAction$
      ?.pipe(takeUntilDestroyed())
      .subscribe((action) => void this.openPreview(action));
  }
  ngOnDestroy() {
    this.revision++;
    this.source = undefined;
  }
  clearPreview() {
    this.revision++;
    this.prepared.set(null);
    this.failed.set(false);
    this.only.set(false);
    this.changed.set(false);
    this.source = undefined;
    this.sourceVersion = undefined;
    this.hidden.set([]);
    this.action.set(undefined);
    const dialog = this.dialog().nativeElement;
    if (dialog.open) dialog.close();
  }
  async openPreview(action?: ReviewAction) {
    if (!action && this.disabled()) return;
    const dialog = this.dialog().nativeElement;
    if (dialog.open) return;
    this.action.set(action);
    this.sourceVersion = this.service.reviewVersion();
    this.source = action?.request ?? this.compose()();
    dialog.showModal();
    await this.refresh(action?.request.reviewed?.draftOnly ?? false);
  }
  protected hide(values: string[]) {
    this.hidden.update((prev) => [...prev, ...values]);
    void this.refresh(this.only());
  }
  protected async refresh(only: boolean) {
    const revision = ++this.revision;
    this.only.set(only);
    this.prepared.set(null);
    this.failed.set(false);
    if (!this.source) return;
    try {
      const review = await this.service.prepareReview(
        this.source,
        only,
        this.hidden(),
        this.action(),
      );
      if (this.revision === revision) this.prepared.set(review);
    } catch {
      if (this.revision === revision) this.failed.set(true);
    }
  }
  protected confirm() {
    const approved = this.prepared(),
      action = this.action();
    if (
      !approved?.reviewed ||
      !approved.content ||
      this.blocked() ||
      !this.source ||
      (!action && this.disabled())
    )
      return;
    const fresh = action?.request ?? this.compose()();
    const now = this.service.reviewVersion();
    const before = approved.reviewed.version;
    if (
      this.sourceVersion?.owner !== now.owner ||
      this.sourceVersion?.id !== now.id ||
      this.sourceVersion?.temporary !== now.temporary
    ) {
      this.clearPreview();
      return;
    }
    if (
      now !== before ||
      this.source.content !== fresh.content ||
      this.source.imageGeneration !== fresh.imageGeneration ||
      this.source.webSearch !== fresh.webSearch ||
      this.source.attachmentIds?.join() !== fresh.attachmentIds?.join()
    ) {
      this.source = fresh;
      this.changed.set(true);
      void this.refresh(this.only());
      return;
    }
    this.clearPreview();
    if (action) this.service.confirmAction(action, approved);
    else this.approved.emit(approved);
  }
}
