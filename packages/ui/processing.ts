// Browser-only projection shared by chat, Trust and the offline statement.
// Only use reviewed public fields. Never copy an API response or a Message into an export.
export interface Party {
  name: string;
  policy: string;
  reviewed_at?: string;
  expires_at?: string;
  policy_reviewed_at?: string;
  policy_expires_at?: string;
}
export interface Check {
  status: 'checked' | 'warning' | 'unknown';
  logging: string;
  retention: string;
  training: string;
  checked_at?: string;
  reviewed_at?: string;
  expires_at?: string;
}
export interface Route {
  name: string;
  provider: string;
  host?: string;
  region?: string;
  processors?: Party[];
  verification?: Check | null;
  // Historical snapshots must never fall back to today's catalogue.
  recordedAt?: number;
  extras?: boolean;
}
export const sources: Record<string, Record<string, string>> = {
  requesty: {
    'Requesty · §6, §8.3': 'https://www.requesty.ai/terms',
    'Requesty · DPA': 'https://www.requesty.ai/dpa',
    'Requesty · Compliance': 'https://docs.requesty.ai/features/compliance-report',
    'Requesty · API': 'https://www.requesty.ai/privacy/subprocessors',
  },
  infomaniak: {
    'Infomaniak · API §6':
      'https://welcome.infomaniak.com/api/components/cgu/latest?id=87&locale=fr_FR#page=3',
    'Infomaniak · DPA':
      'https://www.infomaniak.com/documents/privacy/DPA/Accord_sur_le_traitement_des_donnees_%28DPA%29.pdf',
    'Infomaniak · §15':
      'https://welcome.infomaniak.com/api/web-components/1/cgu/latest?id=1&locale=fr_FR#page=16',
  },
  mistral: {
    'Mistral AI · §4': 'https://legal.mistral.ai/terms/commercial-terms-of-service/',
    'Mistral AI · DPA': 'https://legal.mistral.ai/terms/data-processing-addendum/',
    'Mistral AI · ZDR':
      'https://docs.mistral.ai/admin/monitor-comply/zero-data-retention/',
    'Mistral AI · API': 'https://docs.mistral.ai/inference/regional-inference',
  },
  vertex: {
    'Google Cloud':
      'https://docs.cloud.google.com/gemini/platform/resources/zero-data-retention',
  },
  azure: {
    'Microsoft Foundry':
      'https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy',
  },
  bedrock: {
    AWS: 'https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html',
  },
  nebius: { Nebius: 'https://nebius.com/services/token-factory/inference-service' },
  inceptron: { Inceptron: 'https://www.inceptron.io/privacy' },
};

const hour = 3600000;
const month = 30 * 24 * hour;
const time = (iso?: string) => Date.parse(iso ?? '');
const current = (
  start: string | undefined,
  end: string | undefined,
  at: number,
  max = month,
) => time(start) <= at && at < time(end) && time(end) - time(start) <= max;
export const fields = ['logging', 'retention', 'training'] as const;

export function assess(route: Route, now = Date.now()) {
  const at = route.recordedAt ?? now;
  const parties = route.processors ?? [];
  const first = parties[0]?.policy;
  const gateway = first === 'requesty';
  const wellFormed =
    !!route.name?.trim() &&
    !!route.region?.trim() &&
    !!route.provider?.trim() &&
    route.provider.trim().toLowerCase() === parties[0]?.name?.trim().toLowerCase() &&
    parties.every((p) => !!p.name?.trim() && Object.hasOwn(sources, p.policy)) &&
    (gateway
      ? parties.length === 2 &&
        !['requesty', 'infomaniak'].includes(parties[1].policy) &&
        parties[1].name === route.host
      : parties.length === 1 &&
        (first === 'infomaniak' || first === 'mistral') &&
        !route.verification &&
        !route.host);
  const reviews = parties.map((p) => {
    const contract =
      current(p.reviewed_at, p.expires_at, at) && Object.hasOwn(sources, p.policy);
    const policy =
      current(p.policy_reviewed_at, p.policy_expires_at, at) &&
      Object.hasOwn(sources, p.policy);
    return {
      party: p,
      contract,
      policy,
      reviewed: contract ? p.reviewed_at : policy ? p.policy_reviewed_at : undefined,
      expires: contract ? p.expires_at : policy ? p.policy_expires_at : undefined,
    };
  });
  const raw = route.verification;
  const v = raw && current(raw.checked_at, raw.expires_at, at, hour) ? raw : undefined;
  const warning = !!v && (v.status === 'warning' || fields.some((k) => v[k] === 'yes'));
  const checked =
    v?.status === 'checked' &&
    fields.every((k) => v[k] === 'no') &&
    current(v.reviewed_at, v.expires_at, at);
  const eligible = wellFormed && !route.extras && (!gateway || checked);
  const level =
    eligible && reviews.every((r) => r.contract)
      ? 'contractual'
      : eligible && (gateway || reviews.every((r) => r.policy))
        ? 'policy'
        : 'pending';
  const reason = warning ? 'warning' : route.extras ? 'outside' : level + 'Detail';
  const expires = Math.min(
    ...[v?.expires_at, ...reviews.map((r) => r.expires)]
      .map(time)
      .filter(Number.isFinite),
  );
  return { level, reason, warning, reviews, v, expires };
}

type Labels = (key: string) => string;
export function statement(route: Route, lang: string, t: Labels, now = Date.now()) {
  const { level, reason, reviews, v } = assess(route, now);
  const e = (s: string) =>
    s
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const date = (n: number) =>
    Number.isFinite(n) ? new Date(n).toISOString() : t('checks.missing');
  const link = (url: string, title: string) =>
    '<a rel="noreferrer" href="' + e(url) + '">' + e(title) + '</a>';
  const line = (label: string, value?: string) =>
    '<dt>' + e(t(label)) + '</dt><dd>' + e(value || t('checks.missing')) + '</dd>';
  const p = (key: string) => '<p>' + e(t(key)) + '</p>';
  const path = 'https://cognos.io' + (lang === 'en' ? '' : '/' + lang) + '/trust';
  const sections = reviews
    .map(({ party, contract, policy, reviewed, expires }) => {
      const known = Object.hasOwn(sources, party.policy);
      const terms = known
        ? Object.entries(sources[party.policy])
            .map(([name, href]) => link(href, name))
            .join(' · ')
        : '';
      return (
        '<section><h3>' +
        e(party.name || t('processing.unknownHost')) +
        '</h3>' +
        (known ? p('processing.' + party.policy) : '') +
        '<dl>' +
        line(
          'processing.contract',
          t(contract ? 'processing.reviewed' : 'checks.missing'),
        ) +
        (reviewed
          ? line(
              policy && !contract ? 'evidence.policyReview' : 'processing.reviewed',
              date(time(reviewed)),
            ) + line('evidence.until', date(time(expires)))
          : '') +
        '</dl>' +
        terms +
        '</section>'
      );
    })
    .join('');
  const checks = route.verification
    ? '<dl>' +
      fields
        .map((k) =>
          line(
            'checks.' + k,
            t(
              'checks.' +
                (v?.[k] === 'no' ? k + 'Off' : v?.[k] === 'yes' ? k + 'On' : 'missing'),
            ),
          ),
        )
        .join('') +
      line('checks.api', date(time(v?.checked_at))) +
      line('checks.review', date(time(v?.reviewed_at))) +
      line('evidence.until', date(time(v?.expires_at))) +
      '</dl>'
    : '';
  return `<!doctype html><html lang="${e(lang)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${e(t('evidence.statement'))} · Cognos</title>
<style>body{font:100%/1.5 system-ui;max-width:44rem;margin:auto;padding:4%;overflow-wrap:anywhere}h1,h2,h3,p{margin:.5em 0}dl{display:grid;grid-template-columns:1fr 1fr;gap:.4em}dd{margin:0;font-weight:600;text-align:end}section,header,footer{border-block-start:thin solid;padding-block:1em;break-inside:avoid}a{color:inherit}@media print{body{font-size:10pt}a:after{content:" (" attr(href) ")";font-size:smaller}}</style>
<header>Cognos · Climacrux GmbH · CHE-372.115.477<h1>${e(t('evidence.statement'))}</h1>
<dl>${line('evidence.generated', date(now))}${route.recordedAt !== undefined ? line('evidence.history', date(route.recordedAt)) : ''}${line('evidence.model', route.name)}${line('evidence.region', route.region)}${line('processing.chain', ['Cognos', ...(reviews.length ? reviews.map((r) => r.party.name || t('processing.unknownHost')) : [route.provider, t('processing.unknownHost')])].join(' → '))}</dl>
<h2>${e(t('evidence.' + level))}</h2>${p(reason === 'warning' ? 'checks.warning' : 'evidence.' + reason)}${p('evidence.scope')}${p('checks.limit')}</header>
${sections}${checks}<footer>${p('evidence.note')}${link(path, t('checks.title'))}</footer></html>`;
}

export function downloadStatement(route: Route, lang: string, t: Labels) {
  const blob = new Blob([statement(route, lang, t)], {
    type: 'text/html;charset=utf-8',
  });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = 'Cognos-' + lang + '-' + new Date().toISOString().slice(0, 10) + '.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
