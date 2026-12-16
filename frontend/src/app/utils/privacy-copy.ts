import type { SecurityModalContent } from '@cognos/ui-angular';

import { RegionInput, regionBadgeKey, regionFlag } from './region';
import { ServedModelInfo } from './served-model';

export type TranslateFn = (key: string, params?: Record<string, unknown>) => string;

// Localised "Switzerland | EU | Global" gateway label for a served region.
export const gatewayLabel = (region: RegionInput, t: TranslateFn): string =>
  t('chat.privacy.gateway.' + regionBadgeKey(region));

// Localised auto-delete value: "Off" when never (0 effective days), else the
// "{{count}} days" form. Takes the EFFECTIVE retention (see effectiveRetentionDays).
export const autoDeleteValue = (effectiveDays: number, t: TranslateFn): string =>
  effectiveDays <= 0
    ? t('chat.privacy.autoDelete.off')
    : t('chat.privacy.autoDelete.days', { count: effectiveDays });

// The compact privacy stats line shown in each assistant answer's shield popover.
// Kept as a single interpolated string so translators control word order in each locale.
export const privacyReceiptLine = (
  served: ServedModelInfo,
  effectiveDays: number,
  t: TranslateFn,
  temporary = false,
): string =>
  t(temporary ? 'chat.privacy.temporaryReceipt' : 'chat.privacy.receipt', {
    model: served.modelName,
    region: gatewayLabel(served.region, t),
    retention: autoDeleteValue(effectiveDays, t),
  });

export interface PrivacyPanelContentInputs {
  served: ServedModelInfo;
  temporary?: boolean;
  allowedTier?: string;
  effectiveRetentionDays: number;
  securityUrl: string;
  subprocessorsUrl: string;
  t: TranslateFn;
}

// The model metadata describes a region, not a verified network path.
export const buildPrivacyPanelContent = ({
  served,
  allowedTier,
  temporary,
  effectiveRetentionDays,
  securityUrl,
  subprocessorsUrl,
  t,
}: PrivacyPanelContentInputs): SecurityModalContent => {
  const tier = regionBadgeKey(served.region);
  const modelValue = served.providerName
    ? `${served.modelName} · ${served.providerName}`
    : served.modelName;

  return {
    title: t('chat.privacy.title'),
    items: [
      {
        icon: 'eye-off',
        title: t('chat.privacy.items.readable.title'),
        copy:
          t('chat.empty.live') +
          ' ' +
          t(temporary ? 'chat.empty.outcomeTemp' : 'chat.empty.outcomeSaved'),
      },
      ...(!temporary
        ? [
            {
              icon: 'lock' as const,
              title: t('chat.privacy.items.stored.title'),
              copy:
                t('chat.privacy.items.stored.copy') +
                ' ' +
                t('chat.privacy.items.readable.copy'),
            },
          ]
        : []),
      {
        icon: 'graduation-cap',
        title: t('chat.privacy.items.training.title'),
        copy: t('chat.privacy.items.training.copy'),
      },
    ],
    caveatTitle: t('chat.privacy.caveat.title'),
    caveatCopy: t('chat.privacy.caveat.copy'),
    processingTitle: t('chat.privacy.flow.germany'),
    flowDeviceTitle: t('chat.privacy.flow.device'),
    flowEncryptedSub: t('chat.privacy.flow.encrypted'),
    flowReencryptedSub: t('chat.privacy.flow.reencrypted'),
    computeFlag: regionFlag(served.region),
    computeTitle: t('chat.privacy.gateway.' + tier),
    computeSub: t('chat.privacy.flow.compute'),
    rows: [
      {
        icon: 'sparkles',
        label: t('chat.privacy.rows.model'),
        value: modelValue,
      },
      {
        icon: 'server',
        label: t('chat.privacy.rows.region'),
        value: gatewayLabel(served.region, t),
      },
      ...(allowedTier
        ? [
            {
              icon: 'server' as const,
              label: t('chat.privacy.rows.allowed'),
              value: t('account.dataProcessing.tiers.' + allowedTier + '.name'),
            },
          ]
        : []),
      ...(!temporary
        ? [
            {
              icon: 'eraser' as const,
              label: t('chat.privacy.rows.autoDelete'),
              value: autoDeleteValue(effectiveRetentionDays, t),
            },
          ]
        : []),
    ],
    keysLabel: t('chat.privacy.keysLabel'),
    deviceKeyLabel: t('chat.privacy.deviceKey'),
    verifiedLabel: t('chat.privacy.verified'),
    links: [
      { label: t('chat.privacy.links.security'), href: securityUrl },
      { label: t('chat.privacy.links.subprocessors'), href: subprocessorsUrl },
    ],
    closeLabel: t('common.close'),
  };
};
