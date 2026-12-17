import type { Translator } from '../i18n/ui';

export const continuityPath = '/business/institutional-knowledge';

export const workflows = [
  { key: 'quotes', slug: 'supplier-quote-negotiation', icon: 'ReceiptText' },
  { key: 'translation', slug: 'translate-customer-emails', icon: 'Languages' },
  { key: 'handover', slug: 'shift-handovers', icon: 'Clock' },
] as const;
export type Workflow = (typeof workflows)[number];

export function workflowPath(flow: Workflow) {
  return '/business/' + flow.slug;
}

interface WorkflowCopy {
  kicker: string;
  label: string;
  title: string;
  description: string;
  heading: string;
  lead: string;
  contextLabel: string;
  context: string;
  promptLabel: string;
  prompt: string;
  resultLabel: string;
  result: string;
  questions: { question: string; answer: string }[];
  estimate: string;
}

export function workflowCopy(t: Translator, flow: Workflow) {
  return t.raw<WorkflowCopy>('workflows.' + flow.key);
}
