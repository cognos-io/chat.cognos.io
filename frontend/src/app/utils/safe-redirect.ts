/**
 * safeInternalUrl — validates a post-login redirect target (the `next` query
 * parameter) so it can never become an open redirect.
 *
 * Only app-internal targets are honoured: the value must start with a single
 * '/' — which rules out absolute URLs (`https://evil.example`), scheme-relative
 * URLs (`//evil.example`) and backslash variants browsers normalise to '//'
 * (`/\evil.example`). Anything else returns null and the caller falls back to
 * the default route.
 */
export function safeInternalUrl(target: string | null | undefined): string | null {
  if (!target || !target.startsWith('/')) {
    return null;
  }
  if (target.startsWith('//') || target.startsWith('/\\')) {
    return null;
  }
  return target;
}

/**
 * Maps a marketing `?plan=` query param onto its post-auth app destination.
 * Unknown values return null so callers fall back to '/'.
 */
export function planTargetUrl(
  plan: string | null | undefined,
  interval?: string | null,
): string | null {
  if (plan === 'business') {
    return '/account/team';
  }
  if (plan === 'personal' || plan === 'pro') {
    const suffix =
      interval === 'monthly' || interval === 'yearly' ? `&interval=${interval}` : '';
    return `/pricing?plan=${plan}${suffix}`;
  }
  return null;
}
