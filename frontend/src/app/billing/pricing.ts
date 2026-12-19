import offers from '../../../../backend/internal/billing/offers.json';

export const OFFERS = offers;
export const offerFor = (plan?: string | null) => offers.find((o) => o.plan === plan);
export function euros(
  amount: number,
  digits = 2,
  lang = document.documentElement.lang || 'en',
) {
  return new Intl.NumberFormat(lang, {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount);
}
const seat = offerFor('business')!;
export const BUSINESS = {
  pilotDiscount: seat.pilot_discount_percent!,
  pilotPrice:
    Math.floor((seat.monthly_cents * (100 - seat.pilot_discount_percent!)) / 100) / 100,
  pool: seat.allowance_cents / 100,
  monthly: seat.monthly_cents / 100,
  minimum: 1,
} as const;

export function pilotLink(subject: string, orgId = '') {
  const params = new URLSearchParams({ subject });
  if (orgId) params.set('body', orgId);
  return 'mailto:support@cognos.io?' + params.toString().replaceAll('+', '%20');
}

const billingLocales: Record<string, string> = {
  en: 'en-GB',
  de: 'de-CH',
  fr: 'fr-CH',
  es: 'es-ES',
  pt: 'pt-PT',
  it: 'it-CH',
};

export function formatBillingCount(
  value: number,
  lang = document.documentElement.lang,
): string {
  return new Intl.NumberFormat(billingLocales[lang] ?? 'en-GB').format(value);
}

// The scheduler closes periods in UTC, including on month-end and leap days.
export function billingDate(
  value: string | number | undefined | null,
  short = false,
  lang = document.documentElement.lang,
) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(billingLocales[lang] ?? 'en-GB', {
    day: 'numeric',
    month: short ? 'short' : 'long',
    year: short ? undefined : 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
