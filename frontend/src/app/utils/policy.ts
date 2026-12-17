import { Model } from '@app/interfaces/model';
import { DispatchPolicy } from '@app/interfaces/organisation';

export function applyPolicy(
  models: Model[],
  policy?: DispatchPolicy & { policy_privacy_tier?: string },
): Model[] {
  if (!policy) return models;
  const rank = ['ch_only', 'eu', 'global'];
  const governed =
    !!policy.policy_rules || !!policy.policy_contract || policy.policy_routes != null;
  return models.map((m) => {
    const allowed =
      m.isEligible &&
      (!policy.policy_privacy_tier ||
        rank.indexOf(m.privacyTier) <= rank.indexOf(policy.policy_privacy_tier)) &&
      (!policy.policy_contract || !!m.contractCurrent) &&
      (policy.policy_routes == null ||
        (!!m.hostingRegion &&
          !!m.processors?.length &&
          m.processors.every((p) => p.policy !== 'unknown') &&
          policy.policy_routes.includes(m.routeId ?? '')));
    return {
      ...m,
      isEligible: allowed,
      supportsImageGeneration:
        m.supportsImageGeneration && !governed && !policy.policy_review,
      supportsWebSearch: m.supportsWebSearch && !governed,
      supportsVision:
        m.supportsVision && !policy.policy_contract && !policy.policy_rules,
      supportsFileInput:
        m.supportsFileInput && !policy.policy_contract && !policy.policy_rules,
    };
  });
}
