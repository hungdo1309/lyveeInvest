import { Platform } from 'react-native';
import type {
  AnalyzeResponse,
  SearchResponse,
  SearchResult,
  Snapshot,
} from './types';

export type SnapshotResponse = {
  ticker: string;
  snapshot: Snapshot;
};

/** Simulator/emulator defaults. Physical devices must set EXPO_PUBLIC_API_URL to your PC LAN IP. */
function defaultHost(): string {
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8001';
  }
  return 'http://localhost:8001';
}

const API_BASE = (process.env.EXPO_PUBLIC_API_URL || defaultHost()).replace(/\/$/, '');

/** Shown when Render (or similar) is cold-starting after idle. */
export const API_WAKE_MESSAGE =
  'Refreshing with the latest from Finnhub & Yahoo Finance — hang tight a moment.';

/** Rotating copy while the first market-data request is still loading. */
export const API_WAKE_LINES = [
  'Asking Finnhub & Yahoo what’s moving today…',
  'Chasing down fresh prices…',
  'Polishing the charts until they shine…',
  'Counting candles, one bar at a time…',
  'Scooping up the latest quotes…',
  'Almost there — the numbers are on their way…',
] as const;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => resolve(), ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Skip repeat health pings for a bit after a successful wake (free tier sleeps ~15m). */
let apiAwakeUntil = 0;

/**
 * Ping /api/health until the host responds (or deadline).
 * First call often wakes a sleeping Render free instance (~30–60s).
 */
export async function ensureApiAwake(
  signal?: AbortSignal,
): Promise<{ ok: boolean }> {
  if (Date.now() < apiAwakeUntil) {
    return { ok: true };
  }
  const deadline = Date.now() + 95_000;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const attempt = new AbortController();
    const onAbort = () => attempt.abort();
    signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => attempt.abort(), 50_000);
    try {
      const response = await fetch(`${API_BASE}/api/health`, {
        signal: attempt.signal,
      });
      if (response.ok) {
        apiAwakeUntil = Date.now() + 12 * 60_000;
        return { ok: true };
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError' && signal?.aborted) {
        throw err;
      }
      // Cold start / network blip — keep trying until deadline.
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (Date.now() + 1500 >= deadline) break;
    await sleep(1500, signal);
  }
  return { ok: false };
}

/**
 * Quiet resume ping. Starts a wake if the host slept, without blocking the UI.
 * Skips if a recent health check already succeeded.
 */
export async function keepApiWarm(): Promise<void> {
  if (Date.now() < apiAwakeUntil) return;
  const attempt = new AbortController();
  const timer = setTimeout(() => attempt.abort(), 50_000);
  try {
    const response = await fetch(`${API_BASE}/api/health`, {
      signal: attempt.signal,
    });
    if (response.ok) {
      apiAwakeUntil = Date.now() + 12 * 60_000;
    }
  } catch {
    // Resume ping is best-effort.
  } finally {
    clearTimeout(timer);
  }
}

export type ChartRange = '1d' | '1w' | '1m' | '3m' | '1y' | '5y' | 'all';

export type ChartPoint = {
  t: number;
  close: number;
};

export type ChartResponse = {
  ticker: string;
  range: ChartRange;
  currency: string;
  points: ChartPoint[];
  first: number;
  last: number;
  change: number;
  change_pct: number;
};

const SEARCH_CACHE_TTL_MS = 45_000;
const ANALYZE_CACHE_TTL_MS = 90_000;
const CHART_CACHE_TTL_MS = 90_000;

type CacheEntry<T> = { expiresAt: number; value: T };

const searchCache = new Map<string, CacheEntry<SearchResult[]>>();
const analyzeCache = new Map<string, CacheEntry<AnalyzeResponse>>();
const chartCache = new Map<string, CacheEntry<ChartResponse>>();

export function getApiBaseUrl(): string {
  return API_BASE;
}

export type AppUpdateConfig = {
  minAndroidVersionCode?: number;
  minIosBuildNumber?: number;
  minAppVersion?: string;
  message?: string;
  iosAppStoreId?: string;
};

function toOptionalPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const n = Number.parseInt(value, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

/**
 * Force-update thresholds from the API. Fail open on any error / empty payload
 * so offline users are not hard-blocked.
 */
export async function fetchAppUpdateConfig(): Promise<AppUpdateConfig | null> {
  try {
    const response = await fetch(`${API_BASE}/api/app-update`);
    if (!response.ok) return null;
    const data = (await response.json()) as Record<string, unknown>;
    return {
      minAndroidVersionCode: toOptionalPositiveInt(data.minAndroidVersionCode),
      minIosBuildNumber: toOptionalPositiveInt(data.minIosBuildNumber),
      minAppVersion:
        typeof data.minAppVersion === 'string' ? data.minAppVersion : undefined,
      message: typeof data.message === 'string' ? data.message : undefined,
      iosAppStoreId:
        typeof data.iosAppStoreId === 'string' ? data.iosAppStoreId : undefined,
    };
  } catch {
    return null;
  }
}

function readCache<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
  maxSize: number,
): void {
  if (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function looksLikeColdStart(status?: number, message?: string): boolean {
  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status === 520 ||
    status === 522 ||
    status === 524
  ) {
    return true;
  }
  const text = (message ?? '').toLowerCase();
  return (
    text.includes('network request failed') ||
    text.includes('failed to fetch') ||
    text.includes('network error') ||
    text.includes('timed out') ||
    text.includes('timeout') ||
    text.includes('temporarily unavailable')
  );
}

export function isApiWakeError(message: string | null | undefined): boolean {
  if (!message) return false;
  if (message === API_WAKE_MESSAGE) return true;
  const lower = message.toLowerCase();
  return (
    looksLikeColdStart(undefined, message) ||
    lower.includes('finnhub & yahoo') ||
    lower.includes('waking')
  );
}

async function readError(response: Response): Promise<string> {
  let detail: string | undefined;
  try {
    const body = await response.json();
    if (typeof body?.detail === 'string' && body.detail.trim()) {
      detail = body.detail.trim();
    }
  } catch {
    // ignore non-JSON error bodies
  }
  if (detail) {
    const lower = detail.toLowerCase();
    // Prefer API detail for Yahoo/host data failures; keep wake copy for true cold starts.
    if (
      lower.includes('market data') ||
      lower.includes('yahoo') ||
      lower.includes('scoring failed')
    ) {
      return detail;
    }
    if (looksLikeColdStart(response.status, detail)) {
      return API_WAKE_MESSAGE;
    }
    return detail;
  }
  if (looksLikeColdStart(response.status)) {
    return API_WAKE_MESSAGE;
  }
  return `Request failed (${response.status})`;
}

async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const signal =
    init?.signal instanceof AbortSignal ? init.signal : undefined;

  const once = async (): Promise<Response> => {
    try {
      return await fetch(url, init);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (looksLikeColdStart(undefined, message)) {
        throw new Error(API_WAKE_MESSAGE);
      }
      throw err instanceof Error ? err : new Error(message);
    }
  };

  try {
    const response = await once();
    if (response.ok || !looksLikeColdStart(response.status)) {
      return response;
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    if (!(err instanceof Error) || err.message !== API_WAKE_MESSAGE) {
      throw err;
    }
  }

  // Sleeping host: wait for the wake, then try the real request once more.
  await ensureApiAwake(signal);
  return once();
}

export async function searchTickers(
  query: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const key = query.trim().toLowerCase();
  const cached = readCache(searchCache, key);
  if (cached) return cached;

  const url = `${API_BASE}/api/search?q=${encodeURIComponent(query)}&limit=10`;
  const response = await apiFetch(url, { signal });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as SearchResponse;
  const results = body.results ?? [];
  if (results.length > 0) {
    writeCache(searchCache, key, results, SEARCH_CACHE_TTL_MS, 40);
  }
  return results;
}

export async function fetchSnapshot(
  ticker: string,
  signal?: AbortSignal,
): Promise<SnapshotResponse> {
  const url = `${API_BASE}/api/snapshot?ticker=${encodeURIComponent(ticker)}`;
  const response = await apiFetch(url, { signal });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  return (await response.json()) as SnapshotResponse;
}

export async function fetchChart(
  ticker: string,
  range: ChartRange,
  signal?: AbortSignal,
  options?: { refresh?: boolean },
): Promise<ChartResponse> {
  const symbol = ticker.trim().toUpperCase();
  const key = `${symbol}:${range}`;
  const refresh = options?.refresh === true;
  if (!refresh) {
    const cached = readCache(chartCache, key);
    if (cached) return cached;
  } else {
    chartCache.delete(key);
  }

  const params = new URLSearchParams({ ticker: symbol, range });
  if (refresh) params.set('refresh', 'true');
  const url = `${API_BASE}/api/chart?${params.toString()}`;
  const response = await apiFetch(url, { signal });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as ChartResponse;
  writeCache(chartCache, key, body, CHART_CACHE_TTL_MS, 40);
  return body;
}

export async function fetchPortfolioChart(
  holdings: Array<{ symbol: string; shares: number }>,
  range: ChartRange,
  signal?: AbortSignal,
  options?: { refresh?: boolean },
): Promise<ChartResponse> {
  const legs = holdings
    .filter((row) => row.symbol.trim() && row.shares > 0)
    .map((row) => ({
      symbol: row.symbol.trim().toUpperCase(),
      shares: row.shares,
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const refresh = options?.refresh === true;
  const key = `${range}:${legs.map((row) => `${row.symbol}:${row.shares}`).join(',')}`;
  if (!refresh) {
    const cached = readCache(chartCache, key);
    if (cached) return cached;
  } else {
    chartCache.delete(key);
  }

  const response = await apiFetch(`${API_BASE}/api/portfolio-chart`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ holdings: legs, range, refresh }),
    signal,
  });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as ChartResponse;
  writeCache(chartCache, key, body, CHART_CACHE_TTL_MS, 40);
  return body;
}

export async function analyzeTicker(
  ticker: string,
  signal?: AbortSignal,
  options?: { refresh?: boolean },
): Promise<AnalyzeResponse> {
  const key = ticker.trim().toUpperCase();
  const refresh = options?.refresh === true;
  if (!refresh) {
    const cached = readCache(analyzeCache, key);
    if (cached) return cached;
  } else {
    analyzeCache.delete(key);
  }

  const params = new URLSearchParams({ ticker });
  if (refresh) params.set('refresh', 'true');
  const url = `${API_BASE}/api/analyze?${params.toString()}`;
  const response = await apiFetch(url, { signal });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as AnalyzeResponse;
  writeCache(analyzeCache, key, body, ANALYZE_CACHE_TTL_MS, 30);
  return body;
}
