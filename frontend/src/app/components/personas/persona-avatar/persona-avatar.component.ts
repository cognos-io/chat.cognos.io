import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { CognosIconComponent } from '@cognos/ui-angular';
import type { CognosIconName } from '@cognos/ui/icons';

import { PersonaColor } from '@app/interfaces/persona';

// The persona "identity chip": a rounded square with the persona's icon on a
// pastel background. Reused by the personas page, the editor, the in-chat
// switcher, the pinned chips, and projects so the look stays consistent
// everywhere.
@Component({
  selector: 'app-persona-avatar',
  standalone: true,
  imports: [CognosIconComponent],
  template: `
    <span
      class="persona-avatar"
      [class]="'persona-avatar--' + color()"
      [style.--persona-avatar-size]="size()"
    >
      <cog-icon [name]="icon()" [size]="resolvedIconSize()" />
    </span>
  `,
  styles: `
    .persona-avatar {
      --persona-avatar-size: 40;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      inline-size: calc(var(--persona-avatar-size) * 1px);
      block-size: calc(var(--persona-avatar-size) * 1px);
      border-radius: var(--cog-radius-sm);
      background: var(--persona-avatar-bg, var(--cog-surface-sunken));
      color: var(--persona-avatar-fg, var(--cog-text-subtle));
    }

    .persona-avatar--green {
      --persona-avatar-bg: color-mix(in srgb, #16a34a 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #15803d 72%, var(--cog-text));
    }
    .persona-avatar--blue {
      --persona-avatar-bg: color-mix(in srgb, #2563eb 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #1d4ed8 72%, var(--cog-text));
    }
    .persona-avatar--indigo {
      --persona-avatar-bg: color-mix(in srgb, #4f46e5 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #4338ca 72%, var(--cog-text));
    }
    .persona-avatar--violet {
      --persona-avatar-bg: color-mix(in srgb, #7c3aed 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #6d28d9 72%, var(--cog-text));
    }
    .persona-avatar--teal {
      --persona-avatar-bg: color-mix(in srgb, #0d9488 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #0f766e 72%, var(--cog-text));
    }
    .persona-avatar--sky {
      --persona-avatar-bg: color-mix(in srgb, #0284c7 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #0369a1 72%, var(--cog-text));
    }
    .persona-avatar--amber {
      --persona-avatar-bg: color-mix(in srgb, #d97706 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #b45309 72%, var(--cog-text));
    }
    .persona-avatar--orange {
      --persona-avatar-bg: color-mix(in srgb, #ea580c 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #c2410c 72%, var(--cog-text));
    }
    .persona-avatar--pink {
      --persona-avatar-bg: color-mix(in srgb, #db2777 18%, var(--cog-surface-raised));
      --persona-avatar-fg: color-mix(in srgb, #be185d 72%, var(--cog-text));
    }
    .persona-avatar--slate {
      --persona-avatar-bg: var(--cog-surface-sunken);
      --persona-avatar-fg: var(--cog-text-subtle);
    }
    .persona-avatar--transparent {
      --persona-avatar-bg: transparent;
      --persona-avatar-fg: var(--cog-text-subtle);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PersonaAvatarComponent {
  readonly icon = input.required<CognosIconName>();
  // Accepts the persona palette plus 'transparent' (used by projects) for a
  // fill-free chip.
  readonly color = input.required<PersonaColor | 'transparent'>();
  readonly size = input(40);
  // Optional explicit icon size; defaults to half the box (so the glyph sits
  // inside the chip with even padding). Pass a smaller value for more padding.
  readonly iconSize = input<number>();

  protected readonly resolvedIconSize = computed(
    () => this.iconSize() ?? Math.round(this.size() * 0.5),
  );
}
