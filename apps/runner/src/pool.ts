/** Run `worker` over `items` with at most `concurrency` in flight. A failing item does not stop the rest. */
export async function runPool<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  onError: (error: unknown, item: T, index: number) => void = () => {},
): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      try {
        await worker(items[index]!, index);
      } catch (error) {
        onError(error, items[index]!, index);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, lane));
}
