/** Run every requested refresh in order. What becomes of one is its own row's
 * to say, not permission to skip the rows after it. A cancelled run stops
 * before starting the next row; the row already in flight owns its own
 * abandonment. */
export async function refreshSequentially<Row>(
  rows: readonly Row[],
  refresh: (row: Row) => Promise<void>,
  onSettled: (row: Row) => void = () => {},
  signal?: AbortSignal,
): Promise<void> {
  for (const row of rows) {
    if (signal?.aborted) return;
    try {
      await refresh(row);
    } catch {
      // The refresh function owns the row's failure presentation.
    } finally {
      onSettled(row);
    }
  }
}
