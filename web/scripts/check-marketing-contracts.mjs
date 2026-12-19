import { access, readFile } from 'node:fs/promises';

const locales = ['en', 'de', 'fr', 'es', 'pt', 'it'];
const supportResponsePhrases = {
  en: 'one working week',
  de: 'einer Arbeitswoche',
  fr: 'une semaine ouvrée',
  es: 'una semana laborable',
  pt: 'uma semana útil',
  it: 'una settimana lavorativa',
};
const localeDirectory = new URL('../src/i18n/locales/', import.meta.url);
const offers = JSON.parse(
  await readFile(
    new URL('../../backend/internal/billing/offers.json', import.meta.url),
    'utf8',
  ),
);
for (const locale of locales) {
  const catalogue = JSON.parse(
    await readFile(new URL(`${locale}.json`, localeDirectory), 'utf8'),
  );
  const cards = catalogue.audience.offers;
  const app = JSON.parse(
    await readFile(
      new URL(`../../frontend/src/assets/i18n/${locale}.json`, import.meta.url),
      'utf8',
    ),
  );
  if (
    [app.billing.pricing.assurances.cap.title, app.billing.pricing.assurances.cap.body].join(' ') !== catalogue.audience.cap ||
    app.billing.pricing.rules !== catalogue.audience.vatNote ||
    !/(€2|2 €)/.test(app.billing.pricing.rules)
  ) {
    throw new Error(locale + ' inconsistent or missing small charge rule');
  }
  if (app.team.billing.seatsHint !== catalogue.pages.business.team.lead) {
    throw new Error(locale + ' inconsistent Business seat terms');
  }
  for (const { plan, allowance_cents, monthly_cents, annual_cents } of offers) {
    if (
      app.billing.pricing.offers[plan]?.items[0] !== cards[plan]?.items[0] ||
      !cards[plan]?.items[0]?.includes(String(allowance_cents / 100)) ||
      !JSON.stringify(catalogue.docs.pages['plans-and-pricing']).includes(
        String(annual_cents / 100),
      ) ||
      annual_cents !== 10 * monthly_cents
    ) {
      throw new Error(locale + ' inconsistent offer ' + plan);
    }
  }
  if (
    /CHF|Unlimited|PAYG/i.test(
      JSON.stringify([
        cards,
        catalogue.pages.business,
        catalogue.audience,
        catalogue.hero,
      ]),
    ) ||
    !catalogue.pages.business.team.points[0].includes('117')
  ) {
    throw new Error(locale + ' stale pricing or missing Business example');
  }

  const supportCopy = [
    catalogue.pages.business.form.note,
    catalogue.pages.contact.channels[0].body,
  ];
  for (const copy of supportCopy) {
    if (!copy.includes(supportResponsePhrases[locale])) {
      throw new Error(`${locale}: support response target must be one working week`);
    }
  }
}

// Blog copy follows the same plain-language rule as the rest of the marketing
// site (root CLAUDE.md): write for non-technical readers and never reach for
// crypto jargon. The blog is the easiest place for it to creep back in, because
// posts explain mechanisms, so the ban is enforced rather than remembered.
const bannedBlogJargon = {
  en: ['end-to-end', 'zero-knowledge', 'zero knowledge', 'ciphertext', 'plaintext'],
  de: ['ende-zu-ende', 'zero-knowledge', 'geheimtext', 'klartext'],
  fr: [
    'de bout en bout',
    'zero-knowledge',
    'chiffré de bout',
    'texte chiffré',
    'texte clair',
  ],
  es: ['de extremo a extremo', 'zero-knowledge', 'texto cifrado', 'texto plano'],
  pt: ['de ponta a ponta', 'zero-knowledge', 'texto cifrado', 'texto simples'],
  it: ['end-to-end', 'zero-knowledge', 'testo cifrato', 'testo in chiaro'],
};

/** Every field a post needs before it can render. */
const requiredPostFields = [
  'title',
  'metaTitle',
  'metaDescription',
  'lead',
  'time',
  'heroAlt',
  'sections',
];

for (const locale of locales) {
  const catalogue = JSON.parse(
    await readFile(new URL(`${locale}.json`, localeDirectory), 'utf8'),
  );
  const blog = catalogue.blog;
  if (!blog?.posts || Object.keys(blog.posts).length === 0) {
    throw new Error(`${locale}: the blog catalogue must carry at least one post`);
  }

  for (const [slug, post] of Object.entries(blog.posts)) {
    for (const field of requiredPostFields) {
      if (!post[field] || (Array.isArray(post[field]) && post[field].length === 0)) {
        throw new Error(`${locale}: blog post "${slug}" is missing ${field}`);
      }
    }
    // Images carry meaning here, so every one needs its own description.
    for (const section of post.sections) {
      for (const block of section.blocks) {
        for (const image of block.gallery?.images ?? []) {
          if (!image.alt) {
            throw new Error(`${locale}: a gallery image in "${slug}" has no alt text`);
          }
        }
        if (block.figure && !block.figure.alt) {
          throw new Error(`${locale}: a figure in "${slug}" has no alt text`);
        }
      }
    }
  }

  const blogCopy = JSON.stringify(blog).toLowerCase();
  for (const phrase of bannedBlogJargon[locale]) {
    if (blogCopy.includes(phrase)) {
      throw new Error(
        `${locale}: blog copy must avoid crypto jargon - found "${phrase}". Say what it means instead.`,
      );
    }
  }
}

/** Flatten nested object keys into dotted paths for catalogue-key parity.
 * Arrays are compared as present/absent only (`path[]`).
 *
 * Terms body arrays are absent in non-English catalogues on purpose; see
 * `englishOnlyLegalBodies` below. */
function collectKeys(value, prefix = '') {
  if (Array.isArray(value)) {
    return [prefix ? `${prefix}[]` : '[]'];
  }
  if (value !== null && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .flatMap((key) => collectKeys(value[key], prefix ? `${prefix}.${key}` : key));
  }
  return [prefix];
}

/** The body arrays every legal page is built from. */
const legalBodyFields = ['facts', 'intro', 'sections'];

// Terms remain authoritative in English alone. The privacy notice now
// includes labelled AI translations alongside a link to the English original.
const englishOnlyLegalBodies = ['pages.terms'];

/**
 * Legal pages that must be translated everywhere.
 *
 * Refund is the page a customer reads to find out whether they get their money
 * back, and the explanation must match the published
 * policy in every market we sell to - so an English fallback here is a real
 * problem, not a cosmetic one. Translated in all six as of July 2026.
 */
const translatedLegalBodies = ['pages.privacy', 'pages.refund'];

/** Read a dotted path out of a catalogue. */
function at(catalogue, path) {
  return path.split('.').reduce((cursor, part) => cursor?.[part], catalogue);
}

const optionalUntilTranslated = new Set(
  englishOnlyLegalBodies.flatMap((page) =>
    legalBodyFields.map((field) => `${page}.${field}[]`),
  ),
);

/** Key subtrees translated incrementally, English-only until native copy lands.
 * The documentation catalogue (`docs.*`) ships English first and is translated
 * page-by-page; `useTranslations().raw` falls back to English for any key a
 * locale has not yet filled in. Same rationale as the legal bodies above - a
 * locale may omit these keys (never stub them as empty arrays, which are truthy
 * and would block the English fallback). */
const optionalKeyPrefixes = ['docs.'];
const isOptionalKey = (key) =>
  optionalUntilTranslated.has(key) ||
  optionalKeyPrefixes.some((prefix) => key.startsWith(prefix));

const englishCatalogue = JSON.parse(
  await readFile(new URL('en.json', localeDirectory), 'utf8'),
);
const englishKeys = collectKeys(englishCatalogue).sort();

for (const locale of locales) {
  if (locale === 'en') {
    continue;
  }
  const catalogue = JSON.parse(
    await readFile(new URL(`${locale}.json`, localeDirectory), 'utf8'),
  );
  const keys = collectKeys(catalogue).sort();
  const missing = englishKeys.filter(
    (key) => !keys.includes(key) && !isOptionalKey(key),
  );
  const extra = keys.filter((key) => !englishKeys.includes(key) && !isOptionalKey(key));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `${locale}: catalogue key tree must match en.json` +
        (missing.length ? `; missing ${missing.slice(0, 5).join(', ')}` : '') +
        (extra.length ? `; extra ${extra.slice(0, 5).join(', ')}` : ''),
    );
  }

  // PIN: the English-only legal bodies must be absent here, not empty and not
  // translated. See englishOnlyLegalBodies for why, and update it deliberately
  // if counsel-reviewed copy lands in this language.
  for (const page of englishOnlyLegalBodies) {
    for (const field of legalBodyFields) {
      const value = at(catalogue, `${page}.${field}`);
      if (value === undefined) continue;
      if (Array.isArray(value) && value.length === 0) {
        throw new Error(
          `${locale}: ${page}.${field} must be omitted, not [] - an empty array is truthy and blocks the English fallback`,
        );
      }
      throw new Error(
        `${locale}: ${page}.${field} is translated, but ${page} ships in English only. ` +
          'If counsel has reviewed this language, remove the page from englishOnlyLegalBodies in the same commit.',
      );
    }
  }
}

// Privacy and Refund must be translated in every locale, English included. Asserted
// positively so the translations cannot be quietly dropped the way a catalogue
// subtree can go missing without anything failing.
for (const locale of locales) {
  const catalogue = JSON.parse(
    await readFile(new URL(`${locale}.json`, localeDirectory), 'utf8'),
  );
  for (const page of [
    catalogue.pages.privacy,
    catalogue.pages.subprocessors,
    catalogue.docs.pages['managing-your-subscription'],
  ]) {
    const text = JSON.stringify(page);
    if (/paddle|\bghost\b/i.test(text) || !text.includes('GoodVat') || !text.includes('Mollie')) {
      throw new Error(locale + ' billing providers missing or obsolete');
    }
  }
  const enVendors = englishCatalogue.pages.privacy.sections[15].blocks[2].ul.length;
  const localVendors = catalogue.pages.privacy.sections[15].blocks[2].ul.length;
  if (localVendors !== enVendors) {
    throw new Error(`${locale}: privacy vendor list length ${localVendors} != en ${enVendors}`);
  }
  const enCookies = englishCatalogue.pages.privacy.sections[17].blocks.length;
  const localCookies = catalogue.pages.privacy.sections[17].blocks.length;
  if (localCookies !== enCookies) {
    throw new Error(`${locale}: privacy cookie blocks length ${localCookies} != en ${enCookies}`);
  }
  for (const page of translatedLegalBodies) {
    for (const field of legalBodyFields) {
      const value = at(catalogue, `${page}.${field}`);
      if (!Array.isArray(value) || value.length === 0) {
        throw new Error(
          `${locale}: ${page}.${field} must be a non-empty array - ${page} ships translated in all six locales`,
        );
      }
    }
  }
}

const publicDirectory = new URL('../public/', import.meta.url);

function collectDocsMediaRefs(value, out = new Set()) {
  if (typeof value === 'string' && value.startsWith('/docs-media/')) {
    out.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectDocsMediaRefs(item, out);
    }
  } else if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      collectDocsMediaRefs(child, out);
    }
  }
  return out;
}

for (const locale of locales) {
  const catalogue = JSON.parse(
    await readFile(new URL(`${locale}.json`, localeDirectory), 'utf8'),
  );
  for (const mediaRef of collectDocsMediaRefs(catalogue.docs)) {
    const fileUrl = new URL(mediaRef.replace(/^\//, ''), publicDirectory);
    try {
      await access(fileUrl);
    } catch {
      throw new Error(`${locale}: missing docs media file ${mediaRef}`);
    }
  }
}

console.log('Marketing pricing, support and catalogue-key parity checks passed.');
