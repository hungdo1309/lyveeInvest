import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import type { Holding } from './types';
import { loadHoldings, saveHoldings } from './storage';

const CSV_MIME = 'text/csv';
const CSV_HEADER = 'symbol,name,shares';

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function csvEscape(value: string | number | null | undefined): string {
  if (value == null) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      cells.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

function holdingsToCsv(holdings: Holding[]): string {
  // CRLF + UTF-8 BOM makes Excel / Sheets far more reliable than bare LF UTF-8.
  const lines = [CSV_HEADER];
  for (const row of holdings) {
    lines.push(
      [
        csvEscape(row.symbol),
        csvEscape(row.name),
        csvEscape(row.shares),
      ].join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function normalizeHolding(partial: {
  symbol: string;
  shares: number;
  name?: string | null;
  price?: number | null;
  sector?: string | null;
  updatedAt?: string | null;
  id?: string | null;
}): Holding | null {
  const symbol = partial.symbol.trim().toUpperCase();
  if (!symbol || !Number.isFinite(partial.shares) || partial.shares <= 0) {
    return null;
  }
  return {
    id: partial.id?.trim() ? partial.id.trim() : makeId(),
    symbol,
    name: partial.name?.trim() ? partial.name.trim() : null,
    shares: partial.shares,
    price:
      partial.price != null && Number.isFinite(partial.price)
        ? partial.price
        : null,
    currency: 'USD',
    sector: partial.sector?.trim() ? partial.sector.trim() : null,
    updatedAt:
      partial.updatedAt?.trim()
        ? partial.updatedAt.trim()
        : new Date(0).toISOString(),
  };
}

function parseCsvBackup(raw: string): Holding[] {
  const lines = raw
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    throw new Error('CSV file is empty');
  }

  const headerCells = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const hasHeader =
    headerCells.includes('symbol') && headerCells.includes('shares');
  const startIndex = hasHeader ? 1 : 0;
  const indexOf = (name: string) => headerCells.indexOf(name);

  // Prefer named columns; fall back to symbol,name,shares order.
  const symbolIdx = hasHeader ? indexOf('symbol') : 0;
  const nameIdx = hasHeader ? indexOf('name') : 1;
  const sharesIdx = hasHeader ? indexOf('shares') : 2;

  if (symbolIdx < 0 || sharesIdx < 0) {
    throw new Error('CSV must include symbol and shares columns');
  }

  const holdings: Holding[] = [];
  const seen = new Set<string>();

  for (let i = startIndex; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i]);
    const symbol = cells[symbolIdx] ?? '';
    const shares = Number(cells[sharesIdx]);

    const next = normalizeHolding({
      symbol,
      shares,
      name: nameIdx >= 0 ? cells[nameIdx] ?? null : null,
      // Price/sector are refreshed from Yahoo after import.
      price: null,
      sector: null,
      updatedAt: new Date(0).toISOString(),
      id: null,
    });
    if (!next || seen.has(next.symbol)) continue;
    seen.add(next.symbol);
    holdings.push(next);
  }

  if (holdings.length === 0) {
    throw new Error('No valid holdings found in CSV');
  }
  return holdings;
}

/** Still accepts older JSON backups so prior exports are not stranded. */
function parseJsonBackup(raw: string): Holding[] {
  const parsed = JSON.parse(raw) as unknown;
  let rows: unknown[] = [];
  if (Array.isArray(parsed)) {
    rows = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const bag = parsed as { holdings?: unknown };
    if (!Array.isArray(bag.holdings)) {
      throw new Error('Backup file has no holdings list');
    }
    rows = bag.holdings;
  } else {
    throw new Error('Backup file is not valid JSON');
  }

  const holdings: Holding[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const next = normalizeHolding({
      symbol: typeof item.symbol === 'string' ? item.symbol : '',
      shares: typeof item.shares === 'number' ? item.shares : Number(item.shares),
      name: typeof item.name === 'string' ? item.name : null,
      price: null,
      sector: null,
      updatedAt: new Date(0).toISOString(),
      id: null,
    });
    if (!next || seen.has(next.symbol)) continue;
    seen.add(next.symbol);
    holdings.push(next);
  }
  if (holdings.length === 0) {
    throw new Error('No valid holdings found in backup');
  }
  return holdings;
}

export function parsePortfolioBackup(raw: string): Holding[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Backup file is empty');
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonBackup(trimmed);
  }
  return parseCsvBackup(trimmed);
}

export async function exportPortfolioBackup(): Promise<number> {
  const holdings = await loadHoldings();
  if (holdings.length === 0) {
    throw new Error('Nothing to export yet');
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `lyvee-portfolio-${stamp}.csv`;
  if (!FileSystem.cacheDirectory) {
    throw new Error('File cache is unavailable on this device');
  }
  const path = `${FileSystem.cacheDirectory}${fileName}`;

  await FileSystem.writeAsStringAsync(path, holdingsToCsv(holdings), {
    encoding: FileSystem.EncodingType.UTF8,
  });

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error('Sharing is not available on this device');
  }

  await Sharing.shareAsync(path, {
    // text/csv is correct; some Android apps are picky, so also keep .csv in the name.
    mimeType: CSV_MIME,
    dialogTitle: 'Export portfolio CSV',
    UTI: 'public.comma-separated-values-text',
  });

  return holdings.length;
}

export async function importPortfolioBackup(): Promise<number> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: [
      CSV_MIME,
      'text/comma-separated-values',
      'text/plain',
      'application/json',
      '*/*',
    ],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (picked.canceled || !picked.assets?.[0]?.uri) {
    return 0;
  }

  const uri = picked.assets[0].uri;
  const raw = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  const holdings = parsePortfolioBackup(raw);
  await saveHoldings(holdings);
  return holdings.length;
}
