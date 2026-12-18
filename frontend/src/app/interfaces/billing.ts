// Billing types shared across the chat shell, the plan-gate dialog and the
// account pages. The wire shape (`*_eur`, snake_case) mirrors the backend
// contract in backend/internal/handler/billing.go; the camelCase view models
// are what the Angular layer works with.

export type BillingPlanType = 'trial' | 'personal' | 'pro' | 'business' | 'inactive';

export interface Entitlements {
  project_limit: number;
  persona_limit: number;
  project_memory: boolean;
  documents: boolean;
}

export type BillingStatus =
  'trial' | 'active' | 'cancels_soon' | 'past_due' | 'inactive';

// BillingApiResponse is the raw `GET /api/v1/billing` payload.
export interface BillingApiResponse {
  checkout_enabled?: boolean;
  collection_paused?: boolean;
  plan_type: BillingPlanType;
  status: BillingStatus;
  interval?: 'monthly' | 'annual';
  balance_eur: number;
  trial_seed_eur: number;
  cycle_end_at?: string;
  cancel_at_period_end?: boolean;
  refund_eligible_until_at?: string;
  previous_plan_type?: BillingPlanType;
  currency?: 'EUR';
  allowance_cents?: number;
  reset_at?: string;
  entitlements?: Entitlements;
}

// BillingState is the normalised view the frontend holds in a signal.
export interface BillingState {
  interval?: 'annual' | 'monthly';
  planType: BillingPlanType;
  status?: BillingStatus;
  balanceEur: number;
  trialSeedEur: number;
  allowanceEur?: number;
  entitlements?: Entitlements;
}

// Per-model usage rollup from `GET /api/v1/billing/usage` (ledger metadata
// only — never message content).
export interface UsageModel {
  model_id: string;
  count: number;
  cost_eur: number;
}

// One-per-cycle PAYG heads-up when usage reaches the monthly minimum (OP-014).
// Informational only — never gates Completions.
export interface PaygSoftAlert {
  show: boolean;
  usage_eur: number;
  min_commit_eur: number;
  overage_eur: number;
}

export interface UsageResponse {
  amounts?: {
    used_cents: number;
    remaining_cents: number;
    excess_cents: number;
    allowance_cents: number;
  };
  period_start: string;
  message_count: number;
  by_model: UsageModel[];
  payg_soft_alert?: PaygSoftAlert;
}

// CompletionBillingRestriction is the structured 402 body the `/complete`
// endpoint returns when billing blocks a send (spec).
export interface CompletionBillingRestriction {
  code: 'TRIAL_EXHAUSTED' | 'INACTIVE' | 'PAYMENT_REQUIRED';
  message: string;
  balanceEur?: number;
  estimatedCostEur?: number;
  nextStep?: string;
}

// The two organisation billing gates a completion in an org-owned Project can
// hit (fail closed, docs/business_processes/organisation-lifecycle.md). Both mean the whole
// Organisation is paused — never the member's fault, and never falls back to
// the member's personal balance.
export type OrgBillingRestrictionCode = 'ORG_BILLING_INACTIVE' | 'ORG_BILLING_PAST_DUE';

/**
 * OrgCompletionBillingRestriction is the structured 402 body for a completion
 * blocked by the owning Organisation's billing. `message` is the neutral
 * member copy; `adminMessage` is the one actionable step for Owners/Admins.
 * The viewer's role decides which the UI leads with.
 */
export interface OrgCompletionBillingRestriction {
  code: OrgBillingRestrictionCode;
  organisationId: string;
  organisationName: string;
  message: string;
  adminMessage: string;
}

export interface PlanSelection {
  projects: string[];
  personas: string[];
}
export interface BusinessPilot {
  month: number;
  seats: number;
  unit_cents: number;
  standard_cents: number;
  second: number;
  third: number;
  end: number;
  reminder: number;
  renewal_seats: number;
}
export interface PaymentHistory {
  failed?: boolean;
  prepaid_only?: boolean;
  pilot?: BusinessPilot;
  plan?: string;
  cap_cents?: number | null;
  eligible?: PlanSelection;
  downgrade?: PlanSelection | null;
  collection_paused?: boolean;
  minimum_seats?: number;
  review_required?: boolean;
  invoices: { id: string; number: string; kind: string; gross: number }[];
  pending: boolean;
  checkout_url?: string;
  documents_pending: boolean;
  repair: boolean;
  outstanding: number;
  deferred_cents: number;
  cancelled: boolean;
  renewal: number;
  reset: number;
  seats: number;
  interval?: 'annual' | 'monthly';
  refundable?: string;
}
export interface PaymentQuote {
  pilot?: BusinessPilot;
  id: string;
  currency: 'EUR';
  net: number;
  tax: number;
  gross: number;
}
export type PaymentAction =
  | 'cap'
  | 'downgrade'
  | 'pilot-renewal'
  | 'seats'
  | 'quote'
  | 'checkout'
  | 'retry'
  | 'repair'
  | 'cancel'
  | 'resume'
  | 'refund-request';
