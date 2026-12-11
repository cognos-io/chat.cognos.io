// A long history can take several seconds to seal. Give rendering and input
// a turn between slices while keeping record order and failure propagation.
export async function mapCryptoBatch<T, R>(
  items: readonly T[],
  convert: (item: T, index: number) => R,
): Promise<R[]> {
  const results: R[] = [];
  let started = performance.now();
  for (const [index, item] of items.entries()) {
    results.push(convert(item, index));
    if (index + 1 < items.length && performance.now() - started >= 12) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      started = performance.now();
    }
  }
  return results;
}
