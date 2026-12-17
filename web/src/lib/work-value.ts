import { type Lang, bcp47 } from '../i18n/config.ts';
import { interpolate } from '../i18n/interpolate.ts';
import type { Translator } from '../i18n/ui';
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

export const buyerStudy =
  'https://www.sciencedirect.com/science/article/abs/pii/S0019850124000452';

export const workloadStudy =
  'https://www.oecd.org/en/publications/generative-ai-and-the-sme-workforce_2d08b99d-en/full-report/component-5.html';

export function scenario(workflow?: Workflow['key']) {
  const base = {
    general: { seats: 4, volume: 100 },
    quotes: { seats: 4, volume: 100 },
    translation: { seats: 2, volume: 150 },
    handover: { seats: 2, volume: 60 },
  }[workflow ?? 'general'];
  return { ...base, minutes: 3, hourly: 40 };
}
type Inputs = ReturnType<typeof scenario>;

// Value only time already spent on rework. Never assume that AI recovers it.
export function workFigures(monthlyCents: number, input: Inputs) {
  const { seats, volume, minutes, hourly } = input;
  const seconds = breakEvenSeconds(monthlyCents, seats, volume, hourly);
  const total = volume * minutes;
  const minuteCostNumerator = total * hourly * 100;
  if (
    seconds === null ||
    !Number.isSafeInteger(minutes) ||
    minutes < 0 ||
    !Number.isSafeInteger(minuteCostNumerator)
  )
    return null;
  return {
    minutes: total,
    costCents: Math.round(minuteCostNumerator / 60),
    feeCents: monthlyCents * seats,
    seconds,
  };
}

// Send only the four localised strings needed by the interactive example.
export function workCopy(t: Translator, workflow?: Workflow['key']) {
  return {
    single: t('estimate.single'),
    multiple: t('estimate.examples.' + (workflow ?? 'general')),
    singleSeat: t('estimate.singleSeat'),
    seats: t('estimate.cover'),
  };
}

export function workExample(
  lang: Lang,
  monthlyCents: number,
  input: Inputs,
  copy: ReturnType<typeof workCopy>,
) {
  const figures = workFigures(monthlyCents, input);
  if (!figures) return null;
  const locale = bcp47[lang];
  const currency = (cents: number) =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: cents % 100 ? 2 : 0,
    }).format(cents / 100);
  const unit = (unit: string, n: number) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(
      n,
    );
  const duration = (amount: number, big: string, small: string) =>
    [
      amount >= 60 && unit(big, Math.floor(amount / 60)),
      (amount === 0 || amount % 60 !== 0) && unit(small, amount % 60),
    ]
      .filter(Boolean)
      .join(' ');
  const template = [
    input.volume === 1 ? copy.single : copy.multiple,
    input.seats === 1 ? copy.singleSeat : copy.seats,
  ].join(' ');
  return interpolate(template, {
    seats: input.seats,
    volume: input.volume,
    hourly: currency(input.hourly * 100),
    minutes: unit('minute', input.minutes),
    duration: duration(figures.minutes, 'hour', 'minute'),
    cost: currency(figures.costCents),
    fee: currency(figures.feeCents),
    time: duration(figures.seconds, 'minute', 'second'),
  });
}
