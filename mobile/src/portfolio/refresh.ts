import { API_WAKE_MESSAGE, ensureApiAwake, fetchSnapshot } from '../api/client';
import { isQuoteStale, saveHoldings } from './storage';
import type { Holding } from './types';

const REFRESH_CONCURRENCY = 6;

async function mapPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  let next = 0;

  async function run(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  }

  const pool = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: pool }, () => run()));
  return results;
}

/**
 * Refresh Yahoo quotes only for stale rows (or all when force=true).
 * Persists the result when anything changed.
 */
export async function refreshHoldingQuotes(
  holdings: Holding[],
  options?: { force?: boolean },
): Promise<Holding[]> {
  if (holdings.length === 0) return [];

  const force = options?.force === true;
  const now = Date.now();
  let changed = false;
  const needsNetwork = force || holdings.some((row) => isQuoteStale(row, now));

  if (needsNetwork) {
    const wake = await ensureApiAwake();
    if (!wake.ok) {
      throw new Error(API_WAKE_MESSAGE);
    }
  }

  const updated = await mapPool(holdings, REFRESH_CONCURRENCY, async (row) => {
    if (!force && !isQuoteStale(row, now)) {
      return row;
    }
    try {
      const { snapshot } = await fetchSnapshot(row.symbol);
      changed = true;
      return {
        ...row,
        name: snapshot.name ?? row.name,
        price: snapshot.price,
        currency: 'USD',
        sector: snapshot.sector ?? row.sector,
        updatedAt: new Date().toISOString(),
      } satisfies Holding;
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message === API_WAKE_MESSAGE || err.name === 'AbortError')
      ) {
        throw err;
      }
      return { ...row, currency: 'USD' };
    }
  });

  if (changed || force) {
    await saveHoldings(updated);
  }
  return updated;
}
