import { euros } from '@app/billing/pricing';

export function eurFromRappen(cents: number): string {
  return euros(cents / 100);
}
