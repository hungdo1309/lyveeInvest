import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SQLite from 'expo-sqlite';
import type { Holding } from './types';

const DB_NAME = 'lyvee_portfolio.db';
const LEGACY_KEY = 'lyvee.portfolio.holdings.v1';

/** Skip Yahoo refresh when a quote is newer than this. */
export const QUOTE_TTL_MS = 120_000;

type HoldingRow = {
  id: string;
  symbol: string;
  name: string | null;
  shares: number;
  price: number | null;
  currency: string;
  sector: string | null;
  updated_at: string;
};

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

function rowToHolding(row: HoldingRow): Holding {
  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    shares: row.shares,
    price: row.price,
    currency: row.currency || 'USD',
    sector: row.sector,
    updatedAt: row.updated_at,
  };
}

async function migrateFromAsyncStorage(db: SQLite.SQLiteDatabase): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(LEGACY_KEY);
    if (!raw) return;

    const parsed = JSON.parse(raw) as Holding[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      await AsyncStorage.removeItem(LEGACY_KEY);
      return;
    }

    const existing = await db.getFirstAsync<{ c: number }>(
      'SELECT COUNT(*) AS c FROM holdings',
    );
    if ((existing?.c ?? 0) > 0) {
      await AsyncStorage.removeItem(LEGACY_KEY);
      return;
    }

    await db.withTransactionAsync(async () => {
      for (const holding of parsed) {
        await db.runAsync(
          `INSERT OR REPLACE INTO holdings
            (id, symbol, name, shares, price, currency, sector, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          holding.id,
          holding.symbol,
          holding.name,
          holding.shares,
          holding.price,
          holding.currency || 'USD',
          holding.sector,
          holding.updatedAt,
        );
      }
    });
    await AsyncStorage.removeItem(LEGACY_KEY);
  } catch {
    // Keep SQLite usable even if legacy migration fails.
  }
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS holdings (
          id TEXT PRIMARY KEY NOT NULL,
          symbol TEXT NOT NULL,
          name TEXT,
          shares REAL NOT NULL,
          price REAL,
          currency TEXT NOT NULL DEFAULT 'USD',
          sector TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_holdings_symbol ON holdings(symbol);
      `);
      await migrateFromAsyncStorage(db);
      return db;
    })();
  }
  return dbPromise;
}

export async function loadHoldings(): Promise<Holding[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<HoldingRow>(
    `SELECT id, symbol, name, shares, price, currency, sector, updated_at
     FROM holdings
     ORDER BY symbol COLLATE NOCASE`,
  );
  return rows.map(rowToHolding);
}

export async function upsertHolding(holding: Holding): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO holdings
      (id, symbol, name, shares, price, currency, sector, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    holding.id,
    holding.symbol,
    holding.name,
    holding.shares,
    holding.price,
    'USD',
    holding.sector,
    holding.updatedAt,
  );
}

export async function deleteHolding(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM holdings WHERE id = ?', id);
}

/** Full replace — used after bulk quote refresh. */
export async function saveHoldings(holdings: Holding[]): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM holdings');
    for (const holding of holdings) {
      await db.runAsync(
        `INSERT INTO holdings
          (id, symbol, name, shares, price, currency, sector, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        holding.id,
        holding.symbol,
        holding.name,
        holding.shares,
        holding.price,
        'USD',
        holding.sector,
        holding.updatedAt,
      );
    }
  });
}

export function isQuoteStale(holding: Holding, now = Date.now()): boolean {
  if (holding.price == null) return true;
  const stamped = Date.parse(holding.updatedAt);
  if (!Number.isFinite(stamped)) return true;
  return now - stamped >= QUOTE_TTL_MS;
}
