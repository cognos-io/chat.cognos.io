import offers from '../../../backend/internal/billing/offers.json' with { type: 'json' };
import { type Lang, bcp47 } from '../i18n/config.ts';
import type { Translator } from '../i18n/ui';

export function businessPilot(t: Translator, lang: Lang) {
  const offer = offers.find((o) => o.plan === 'business')!;
  const discount = offer.pilot_discount_percent!;
  const amount = Math.floor((offer.monthly_cents * (100 - discount)) / 100);
  const price = (cents: number) =>
    new Intl.NumberFormat(bcp47[lang], {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: cents % 100 ? 2 : 0,
    }).format(cents / 100);
  return {
    title: t('pilot.title'),
    short: t('pilot.short', { price: price(amount) }),
    setup: t('pilot.setup'),
    teaser: t('pilot.teaser', { price: price(amount), discount }),
    team: t('pilot.team', { pool: price(offer.allowance_cents) }),
    cap: t('pilot.cap'),
    end: t('pilot.end', { standard: price(offer.monthly_cents) }),
    request: t('pilot.request'),
  };
}
