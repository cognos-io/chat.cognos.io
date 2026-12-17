// An example or measured trial spend, never a published model rate.
export const exampleCents = 25;

export function taskCount(allowanceCents: number, sampleCents: number, seats: number) {
  const numerator = allowanceCents * seats * 5;
  if (
    ![allowanceCents, sampleCents, seats, numerator].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    )
  ) {
    return null;
  }
  return Math.floor(numerator / sampleCents);
}
