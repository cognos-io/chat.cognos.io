import { Base64 } from 'js-base64';
import { z } from 'zod';

import { createSealedBox, openSealedBox } from '../crypto/sealed-box';
import type { KeyPair } from '../interfaces/key-pair';
import type { RedactionCandidate } from './redaction-types';

const schema = z.strictObject({
  phrases: z.string(),
  prefixes: z.string(),
  amounts: z.boolean(),
  percentages: z.boolean(),
});
export type Rules = z.infer<typeof schema>;

function compile(r: Rules) {
  const rules: { value: string; digits: number }[] = [];
  const seen = new Set<string>();
  for (const [field, prefix] of [
    [r.phrases, false],
    [r.prefixes, true],
  ] as const) {
    if (!field) continue;
    for (const line of field.normalize('NFC').split('\n')) {
      const match = prefix ? /^(.+) ([1-9]|1[0-6])$/u.exec(line) : null;
      const value = prefix ? match?.[1] : line.replaceAll('\\n', '\n');
      const digits = Number(match?.[2] ?? 0);
      const key = JSON.stringify([value, digits]);
      if (
        !value?.trim() ||
        value.trim() !== value ||
        [...value].length > 128 ||
        rules.length >= 100 ||
        seen.has(key) ||
        [...value].some((c) => c.charCodeAt(0) < 32 && c !== '\n')
      )
        throw new Error('Invalid policy');
      rules.push({ value, digits });
      seen.add(key);
    }
  }
  return rules;
}
export function parseRules(
  phrases: string,
  prefixes: string,
  amounts: boolean,
  percentages: boolean,
): Rules {
  const r = schema.parse({ phrases, prefixes, amounts, percentages });
  compile(r);
  return r;
}
const purpose = (org: string, user: string, revision: number) =>
  ['business-rules', org, user, revision].join('/');
export function sealRules(
  r: Rules,
  key: Uint8Array,
  org: string,
  user: string,
  revision: number,
) {
  compile(r);
  return Base64.fromUint8Array(
    createSealedBox(
      new TextEncoder().encode(JSON.stringify(r)),
      key,
      purpose(org, user, revision),
    ),
  );
}
export function openRules(
  box: string,
  pair: KeyPair,
  org: string,
  user: string,
  revision: number,
) {
  const bytes = openSealedBox(
    Base64.toUint8Array(box),
    pair,
    purpose(org, user, revision),
  );
  try {
    const r = schema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    );
    compile(r);
    return r;
  } finally {
    bytes.fill(0);
  }
}

// Input and output offsets are in NFC. The range difference array covers
// overlapping phrases without allocating a candidate per occurrence.
export function businessMatches(
  input: string,
  r: Rules,
  personal: readonly RedactionCandidate[] = [],
): RedactionCandidate[] {
  const text = input.normalize('NFC');
  const marks = new Int32Array(text.length + 1);
  function mark(start: number, end: number) {
    marks[start]++;
    marks[end]--;
  }
  for (const match of personal) {
    if (text.slice(match.start, match.end) !== match.value)
      throw new Error('Stale redaction');
    mark(match.start, match.end);
  }
  for (const { value, digits } of compile(r)) {
    for (let i = text.indexOf(value); i >= 0; i = text.indexOf(value, i + 1)) {
      const end = i + value.length;
      if (
        digits &&
        (!/^[0-9]+$/.test(text.slice(end, end + digits)) ||
          end + digits > text.length ||
          /[0-9]/.test(text[end + digits] ?? ''))
      )
        continue;
      mark(i, end + digits);
    }
  }
  // Require a currency marker or percent sign. Consume signed and grouped
  // amounts as one span, including Swiss and European grouping separators.
  const number = String.raw`(?<![0-9./-])[+−-]?[0-9]{1,20}(?:[.,'’\u00a0\u202f ][0-9]{3}){0,6}(?:[.,][0-9]{1,8})?`;
  const currency = String.raw`(?:\p{Sc}|(?<!\p{L})(?:CHF|EUR|GBP|USD)(?!\p{L}))`;
  const patterns = [];
  if (r.amounts)
    patterns.push(
      currency + '\\s{0,3}' + number + '(?![0-9]|[.,][0-9])',
      number + '\\s{0,3}' + currency + '(?![0-9])',
    );
  if (r.percentages) patterns.push(number + '\\s{0,3}%');
  for (const pattern of patterns) {
    for (const m of text.matchAll(new RegExp(pattern, 'giu')))
      mark(m.index, m.index + m[0].length);
  }
  const out: RedactionCandidate[] = [];
  let start = 0,
    depth = 0;
  for (let i = 0; i < marks.length; i++) {
    const next = depth + marks[i];
    if (!depth && next) start = i;
    if (depth && !next) {
      const value = text.slice(start, i);
      out.push({
        type: 'custom',
        confidence: 'high',
        detector: 'business:v1',
        start,
        end: i,
        value,
        normalized: value,
      });
    }
    depth = next;
  }
  return out;
}
