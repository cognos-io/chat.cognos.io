import { sources } from '@cognos/ui/processing';

import { COMPANY, CONTACT_EMAILS } from '../config';
import type { Translator } from '../i18n/ui';

export const comparisons = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
export const trustPaths = [
  '/encrypted-ai-chat',
  '/multiple-ai-models',
  '/data-processing',
  '/trust',
  '/impressum',
  ...Object.keys(comparisons).map((k) => '/compare/' + k),
];
const comparisonSources = {
  chatgpt: {
    ChatGPT: 'https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt',
    'ChatGPT PIN':
      'https://help.openai.com/en/articles/20001411-using-locked-chats-in-chatgpt',
    'OpenAI EKM':
      'https://help.openai.com/en/articles/20000943-openai-enterprise-key-management-ekm-overview',
    'ChatGPT Browser':
      'https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt',
  },
  claude: {
    Claude:
      'https://privacy.claude.com/en/articles/10023580-is-my-data-used-for-model-training',
    'Claude for Work':
      'https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training',
    'Claude Enterprise':
      'https://claude.com/changelog/customer-managed-keys-claude-enterprise',
    'Claude Cowork':
      'https://support.claude.com/en/articles/13364135-use-claude-cowork-safely',
  },
  gemini: {
    Gemini: 'https://support.google.com/gemini/answer/13594961?hl=en',
    'Google Workspace':
      'https://support.google.com/docs/answer/13952129?co=DASHER._Family%3DBusiness-Enterprise&hl=en',
    'Google Connected Apps': 'https://support.google.com/gemini/answer/16836988?hl=en',
  },
};

interface Section {
  levels?: { label: string; description: string }[];
  policy?: string;
  title: string;
  body: string;
  links?: Record<string, string>;
}
interface TrustPage {
  title: string;
  heading: string;
  lead: string;
  sections: Section[];
}

export function trustPage(path: string, t: Translator): TrustPage {
  const tr = (key: string) => t('trust.' + key);
  const page = (key: string, sections: Section[], lead: string): TrustPage => ({
    title: tr(key),
    heading: tr(key),
    sections,
    lead,
  });
  if (path === '/trust') {
    const providers = trustPage('/data-processing', t).sections;
    return {
      title: t('checks.title'),
      heading: t('checks.title'),
      lead: t('checks.lead'),
      sections: [
        { title: t('checks.routes'), body: t('checks.guide') },
        {
          title: t('checks.our'),
          body: [t('checks.policy'), t('checks.scope'), tr('ownership')].join(' '),
        },
        {
          title: t('checks.method'),
          body: t('checks.how') + ' ' + t('checks.limit'),
          levels: ['contractual', 'policy', 'pending'].map((level) => ({
            label: t('evidence.' + level),
            description: t('evidence.' + level + 'Detail'),
          })),
          links: {
            'Requesty · API':
              'https://docs.requesty.ai/api-reference/endpoint/manage-apikey/manage-api-key-get',
            'Requesty · API /models':
              'https://docs.requesty.ai/api-reference/endpoint/models-list',
            'Requesty · ZDR': 'https://docs.requesty.ai/features/compliance-report',
          },
        },
        ...providers.filter(
          (section) =>
            section.policy ||
            section.title === tr('data.search') ||
            section.title === tr('data.handling'),
        ),
      ],
    };
  }
  if (path === '/impressum') {
    return page(
      'legal',
      [
        {
          title: tr('company'),
          body: [
            COMPANY.legalName,
            ...COMPANY.addressLines.slice(0, -1),
            tr('country'),
          ].join(', '),
          links: { [COMPANY.uid]: COMPANY.registerUrl },
        },
        {
          title: t('footer.company.contact'),
          body: COMPANY.legalName,
          links: { [CONTACT_EMAILS.support]: 'mailto:' + CONTACT_EMAILS.support },
        },
      ],
      COMPANY.legalName + ' · ' + COMPANY.uid,
    );
  }
  if (path === '/data-processing') {
    return page(
      'policy',
      [
        { title: 'Cognos', body: tr('data.processing') + ' ' + tr('providers') },
        {
          title: tr('data.handling'),
          body: tr('data.retention') + ' ' + t('processing.criteria'),
        },
        {
          policy: 'requesty',
          title: 'Requesty',
          body: tr('data.gateway') + ' ' + t('processing.requesty'),
          links: {
            ...sources['requesty'],
            [t('footer.company.privacy')]: 'https://www.requesty.ai/privacy',

            'Requesty · ZDR': 'https://docs.requesty.ai/features/data-privacy',
            'Requesty · Approved Models':
              'https://docs.requesty.ai/features/approved-models',
          },
        },
        {
          policy: 'azure',
          title: 'Microsoft Azure',
          body: tr('data.azure'),
          links: {
            'Requesty · Azure': 'https://www.requesty.ai/models/azure',
            'Microsoft Foundry':
              'https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy',
            'Azure OpenAI':
              'https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/abuse-monitoring',
          },
        },
        {
          policy: 'bedrock',
          title: 'Amazon Bedrock',
          body: tr('data.aws'),
          links: {
            'Requesty · Bedrock': 'https://www.requesty.ai/models/bedrock',
            AWS: 'https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html',
            'AWS FAQ': 'https://aws.amazon.com/bedrock/faqs/',
          },
        },
        {
          policy: 'vertex',
          title: 'Google Vertex AI',
          body: tr('data.google'),
          links: {
            'Requesty · Vertex': 'https://www.requesty.ai/models/vertex',
            'Google Cloud':
              'https://docs.cloud.google.com/gemini/platform/resources/zero-data-retention',
            'Google Cloud §20': 'https://cloud.google.com/terms/service-terms',
          },
        },
        {
          policy: 'nebius',
          title: 'Nebius',
          body: t('processing.nebius'),
          links: {
            'Requesty · Nebius': 'https://www.requesty.ai/models/nebius',
            Nebius: 'https://nebius.com/services/token-factory/inference-service',
          },
        },
        {
          policy: 'inceptron',
          title: 'Inceptron',
          body: t('processing.inceptron'),
          links: {
            'Requesty · Kimi K2.6': 'https://www.requesty.ai/model/moonshot/kimi-k2.6',
            Inceptron: 'https://www.inceptron.io/privacy',
          },
        },
        {
          policy: 'infomaniak',
          title: 'Infomaniak',
          body: tr('data.ch'),
          links: {
            ...sources['infomaniak'],
            'Infomaniak · API §6 (EN)':
              'https://welcome.infomaniak.com/api/components/cgu/latest?id=87&locale=en_GB#page=3',
          },
        },
        {
          policy: 'mistral',
          title: t('processing.directMistral'),
          body: t('processing.mistral'),
          links: {
            ...sources['mistral'],
          },
        },
        {
          title: tr('data.search'),
          body: tr('data.tools'),
          links: { Requesty: 'https://docs.requesty.ai/features/web-search' },
        },
        { title: t('features.items.5.title'), body: tr('ownership') },
      ],
      tr('data.lead'),
    );
  }
  if (path.startsWith('/compare/')) {
    const id = path.slice(9) as keyof typeof comparisons;
    const name = comparisons[id];
    return {
      title: 'Cognos vs ' + name + ' | ' + tr('privacy'),
      heading: 'Cognos vs ' + name,
      lead: tr(id + '.title'),
      sections: [
        { title: tr(id + '.task'), body: tr(id + '.example') },
        { title: tr('keys'), body: tr('difference') + ' ' + tr('storage') },
        {
          title: tr('models'),
          body: tr('processing') + ' ' + tr('region') + ' ' + tr('providers'),
        },
        { title: tr('agents.title'), body: tr(id + '.body') + ' ' + tr('agents.body') },
        { title: tr('sources'), body: name, links: comparisonSources[id] },
      ],
    };
  }
  const vault = path === '/encrypted-ai-chat';
  const article = t.raw<Omit<TrustPage, 'title'>>(
    'trust.' + (vault ? 'vault' : 'multimodel'),
  );
  return { title: tr(vault ? 'keys' : 'models'), ...article };
}
