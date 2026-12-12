import React, { useCallback, useMemo, useRef } from 'react';
import {
  fetchPortfolioChart,
  type ChartRange,
  type ChartResponse,
} from '../api/client';
import { PriceChart } from './PriceChart';

type Leg = { symbol: string; shares: number };

type Props = {
  holdings: Leg[];
  /** Stable headline total; does not change when the range buttons change. */
  liveTotal: number | null;
  refreshToken?: number;
  onScrubbingChange?: (scrubbing: boolean) => void;
};

export function PortfolioValueChart({
  holdings,
  liveTotal,
  refreshToken = 0,
  onScrubbingChange,
}: Props) {
  const seriesKey = useMemo(
    () =>
      holdings
        .map((row) => `${row.symbol.toUpperCase()}:${row.shares}`)
        .sort()
        .join('|'),
    [holdings],
  );
  const holdingsRef = useRef(holdings);
  holdingsRef.current = holdings;

  const loadChart = useCallback(
    (range: ChartRange, signal: AbortSignal, refresh: boolean) => {
      return fetchPortfolioChart(holdingsRef.current, range, signal, {
        refresh,
      }) as Promise<ChartResponse>;
    },
    [seriesKey],
  );

  return (
    <PriceChart
      seriesKey={seriesKey}
      loadChart={loadChart}
      currentPrice={liveTotal}
      refreshToken={refreshToken}
      onScrubbingChange={onScrubbingChange}
      testID="portfolio-value-chart"
      dateOnlyScrub
      compareToStart
      headerInset
    />
  );
}
