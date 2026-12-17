import { bcp47 } from '../i18n/config.ts';
import type { Lang, Translator } from '../i18n/ui';
import type { Workflow } from './workflows';

const valid = (n: number) => Number.isSafeInteger(n) && n > 0;

// Round up so the illustrated saving covers the whole monthly base fee.
export function breakEvenSeconds(
  monthlyCents: number,
  seats: number,
  volume: number,
  hourlyEuros: number,
) {
  const fee = monthlyCents * seats * 36;
  const work = volume * hourlyEuros;
  if (![monthlyCents, seats, volume, hourlyEuros, fee, work].every(valid)) return null;
  return Math.ceil(fee / work);
}

export function sampleAverage(cents: number, locale: string) {
  return valid(cents)
    ? new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'EUR',
        maximumFractionDigits: 3,
      }).format(cents / 500)
    : null;
}

export const scenarios = {
  quotes: { seats: 4, volume: 100 },
  translation: { seats: 2, volume: 150 },
  handover: { seats: 2, volume: 60 },
} as const;

export function workExample(
  t: Translator,
  lang: Lang,
  monthlyCents: number,
  key: Workflow['key'] = 'quotes',
) {
  const { seats, volume } = scenarios[key];
  const hourly = 40;
  const seconds = breakEvenSeconds(monthlyCents, seats, volume, hourly);
  if (seconds === null) return '';
  const currency = new Intl.NumberFormat(bcp47[lang], {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 0,
  });
  const unit = (name: string, n: number) =>
    new Intl.NumberFormat(bcp47[lang], {
      style: 'unit',
      unit: name,
      unitDisplay: 'short',
    }).format(n);
  const time = [
    seconds >= 60 && unit('minute', Math.floor(seconds / 60)),
    seconds % 60 && unit('second', seconds % 60),
  ]
    .filter(Boolean)
    .join(' ');
  return t('estimate.examples.' + key, {
    seats,
    volume,
    time,
    hourly: currency.format(hourly),
    fee: currency.format((monthlyCents * seats) / 100),
  });
}
