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
