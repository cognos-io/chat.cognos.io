// Composer and Review must suggest the same literal values. Only an explicit
// choice converts a suggested price or percentage into a custom redaction.
const amounts =
  /(?:[£€$]|\b(?:CHF|EUR|USD|GBP))\s?\d(?:[\d'’.,\u00a0 ]*\d)?|\b\d{1,16}(?:['’.,\u00a0 ]\d{3})*(?:[.,]\d{1,2})?\s?(?:[€£$%]|CHF\b|EUR\b|USD\b|GBP\b)/gu;

export function* visibleAmounts(text: string) {
  for (const [value] of text.matchAll(amounts)) yield value;
}
