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
export const BUSINESS = { monthly: seat.monthly_cents / 100, minimum: 1 } as const;

const billingLocales: Record<string, string> = {
  en: 'en-GB',
  de: 'de-CH',
  fr: 'fr-CH',
  es: 'es-ES',
  pt: 'pt-PT',
  it: 'it-CH',
};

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
