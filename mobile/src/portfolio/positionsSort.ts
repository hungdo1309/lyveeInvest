import { holdingValue } from './math';
import type { Holding, HoldingSlice } from './types';

export type PositionsSortKey = 'value' | 'shares' | 'symbol';
export type PositionsSortDir = 'asc' | 'desc';

export const POSITIONS_SORT_KEYS: {
  key: PositionsSortKey;
  label: string;
  defaultDir: PositionsSortDir;
}[] = [
  { key: 'value', label: 'Value', defaultDir: 'desc' },
  { key: 'shares', label: 'Shares', defaultDir: 'desc' },
  { key: 'symbol', label: 'Symbol', defaultDir: 'asc' },
];

export function positionsSortLabel(
  key: PositionsSortKey,
  dir: PositionsSortDir,
): string {
  if (key === 'symbol') {
    return dir === 'asc' ? 'Symbol A–Z' : 'Symbol Z–A';
  }
  const name = key === 'value' ? 'Value' : 'Shares';
  return `${name} ${dir === 'desc' ? '↓' : '↑'}`;
}

export function positionsSortMenuLabel(
  key: PositionsSortKey,
  dir: PositionsSortDir,
  active: boolean,
): string {
  if (!active) {
    return POSITIONS_SORT_KEYS.find((opt) => opt.key === key)?.label ?? key;
  }
  return positionsSortLabel(key, dir);
}

export function applyPositionsSortSelection(
  currentKey: PositionsSortKey,
  currentDir: PositionsSortDir,
  selectedKey: PositionsSortKey,
): { key: PositionsSortKey; dir: PositionsSortDir } {
  if (selectedKey === currentKey) {
    return {
      key: currentKey,
      dir: currentDir === 'asc' ? 'desc' : 'asc',
    };
  }
  const fallback = POSITIONS_SORT_KEYS.find((opt) => opt.key === selectedKey);
  return {
    key: selectedKey,
    dir: fallback?.defaultDir ?? 'desc',
  };
}

export function compareByPositionsSort<
  T extends { symbol: string; shares: number; value?: number },
>(
  a: T,
  b: T,
  key: PositionsSortKey,
  dir: PositionsSortDir,
  valueOf: (row: T) => number = (row) => row.value ?? 0,
): number {
  const sign = dir === 'asc' ? 1 : -1;
  switch (key) {
    case 'shares':
      return (a.shares - b.shares) * sign;
    case 'symbol':
      return a.symbol.localeCompare(b.symbol) * sign;
    case 'value':
    default:
      return (valueOf(a) - valueOf(b)) * sign;
  }
}

export function sortHoldings(
  holdings: Holding[],
  key: PositionsSortKey,
  dir: PositionsSortDir,
): Holding[] {
  return [...holdings].sort((a, b) =>
    compareByPositionsSort(a, b, key, dir, holdingValue),
  );
}

export function sortHoldingSlices(
  slices: HoldingSlice[],
  key: PositionsSortKey,
  dir: PositionsSortDir,
): HoldingSlice[] {
  return [...slices].sort((a, b) => compareByPositionsSort(a, b, key, dir));
}
