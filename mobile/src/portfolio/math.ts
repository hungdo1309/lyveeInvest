import type { Holding, HoldingSlice, SectorExposure } from './types';

/** First colors stay curated; later indices get unique generated hues. */
const BASE_SLICE_COLORS = [
  '#00C805',
  '#38BDF8',
  '#F59E0B',
  '#A78BFA',
  '#F472B6',
  '#34D399',
  '#FB7185',
  '#60A5FA',
];

const SECTOR_COLORS: Record<string, string> = {
  Technology: '#F97316',
  'Communication Services': '#38BDF8',
  'Consumer Cyclical': '#F472B6',
  'Consumer Defensive': '#34D399',
  Energy: '#F59E0B',
  Financial: '#A78BFA',
  'Financial Services': '#A78BFA',
  Healthcare: '#FB7185',
  Industrials: '#94A3B8',
  'Basic Materials': '#D97706',
  'Real Estate': '#2DD4BF',
  Utilities: '#67E8F9',
  Unknown: '#64748B',
};

const GOLDEN_ANGLE = 137.508;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const light = Math.max(0, Math.min(100, l)) / 100;
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) => clampByte((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Stable unique-ish color for any index — no palette wrap/cycle. */
export function colorAt(index: number): string {
  if (index >= 0 && index < BASE_SLICE_COLORS.length) {
    return BASE_SLICE_COLORS[index];
  }
  const i = Math.max(0, index);
  const hue = (i * GOLDEN_ANGLE) % 360;
  const sat = 62 + (i % 5) * 4;
  const light = 50 + (i % 4) * 5;
  return hslToHex(hue, sat, light);
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function sectorColor(sector: string): string {
  if (SECTOR_COLORS[sector]) return SECTOR_COLORS[sector];
  // Offset into generated range so we don't collide with the first base slices.
  return colorAt(BASE_SLICE_COLORS.length + (hashString(sector) % 10_000));
}

export function holdingValue(holding: Holding): number {
  if (holding.price == null || !Number.isFinite(holding.price)) return 0;
  return holding.shares * holding.price;
}

export function portfolioTotal(holdings: Holding[]): number {
  return holdings.reduce((sum, row) => sum + holdingValue(row), 0);
}

export function holdingSlices(holdings: Holding[]): HoldingSlice[] {
  const total = portfolioTotal(holdings);
  return holdings
    .map((row) => {
      const value = holdingValue(row);
      return {
        id: row.id,
        symbol: row.symbol,
        label: row.name ? `${row.symbol}` : row.symbol,
        shares: row.shares,
        value,
        weight: total > 0 ? value / total : 0,
      };
    })
    .sort((a, b) => b.value - a.value)
    .map((row, index) => ({
      ...row,
      color: colorAt(index),
    }));
}

export function sectorExposures(holdings: Holding[]): SectorExposure[] {
  const total = portfolioTotal(holdings);
  const map = new Map<
    string,
    {
      value: number;
      rows: Array<{ id: string; symbol: string; shares: number; value: number }>;
    }
  >();

  for (const row of holdings) {
    const sector = row.sector?.trim() || 'Unknown';
    const value = holdingValue(row);
    const current = map.get(sector) ?? { value: 0, rows: [] };
    current.value += value;
    current.rows.push({
      id: row.id,
      symbol: row.symbol,
      shares: row.shares,
      value,
    });
    map.set(sector, current);
  }

  return [...map.entries()]
    .map(([sector, data]) => ({
      sector,
      value: data.value,
      sources: data.rows.length,
      weight: total > 0 ? data.value / total : 0,
      color: sectorColor(sector),
      feeds: data.rows
        .map((row) => ({
          id: row.id,
          symbol: row.symbol,
          shares: row.shares,
          value: row.value,
          weight: total > 0 ? row.value / total : 0,
          weightInSector: data.value > 0 ? row.value / data.value : 0,
        }))
        .sort((a, b) => b.weight - a.weight),
    }))
    .sort((a, b) => b.weight - a.weight);
}

export function formatShares(shares: number): string {
  if (!Number.isFinite(shares)) return '—';
  try {
    return `${new Intl.NumberFormat('en-US', {
      maximumFractionDigits: Number.isInteger(shares) ? 0 : 4,
    }).format(shares)} shares`;
  } catch {
    return `${Number.isInteger(shares) ? String(shares) : shares.toFixed(4)} shares`;
  }
}

export function formatMoney(value: number, _currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: value >= 100 ? 0 : 2,
    }).format(value);
  } catch {
    return `$${value.toFixed(value >= 100 ? 0 : 2)}`;
  }
}

export function formatPct(weight: number, digits = 1): string {
  return `${(weight * 100).toFixed(digits)}%`;
}
