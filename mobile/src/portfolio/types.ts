export type Holding = {
  id: string;
  symbol: string;
  name: string | null;
  shares: number;
  price: number | null;
  currency: string;
  sector: string | null;
  updatedAt: string;
};

/** Prefill Edit holdings from the ticker results page. */
export type HoldingsPrefill = {
  symbol: string;
  name: string;
  sector: string | null;
  editingId: string | null;
  shares: number | null;
};

export type HoldingSlice = {
  id: string;
  symbol: string;
  label: string;
  shares: number;
  value: number;
  weight: number;
  color: string;
};

export type SectorFeed = {
  id: string;
  symbol: string;
  shares: number;
  value: number;
  /** Share of total portfolio value (0–1). */
  weight: number;
  /** Share of this sector's value (0–1). */
  weightInSector: number;
};

export type SectorExposure = {
  sector: string;
  value: number;
  weight: number;
  color: string;
  sources: number;
  feeds: SectorFeed[];
};
