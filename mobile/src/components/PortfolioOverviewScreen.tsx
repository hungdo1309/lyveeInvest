import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  formatMoney,
  formatPct,
  formatShares,
  holdingSlices,
  portfolioTotal,
  sectorExposures,
} from '../portfolio/math';
import {
  applyPositionsSortSelection,
  sortHoldingSlices,
  type PositionsSortDir,
  type PositionsSortKey,
} from '../portfolio/positionsSort';
import { refreshHoldingQuotes } from '../portfolio/refresh';
import { loadHoldings } from '../portfolio/storage';
import type { Holding } from '../portfolio/types';
import { colors, fonts, radius, space } from '../theme/colors';
import { PortfolioDonut } from './PortfolioDonut';
import { PortfolioGrade } from './PortfolioGrade';
import { PortfolioValueChart } from './PortfolioValueChart';
import { PositionsSortDropdown } from './PositionsSortDropdown';

const HOLDINGS_PAGE_SIZE = 5;

type Props = {
  onBack?: () => void;
  onEdit: () => void;
  onOpenTicker: (symbol: string) => void;
  /** Render inside the home screen, under ticker search. No back bar or nested scroll. */
  embedded?: boolean;
  refreshToken?: number;
  onBusyChange?: (busy: boolean) => void;
  onScrubbingChange?: (scrubbing: boolean) => void;
};

export function PortfolioOverviewScreen({
  onBack,
  onEdit,
  onOpenTicker,
  embedded = false,
  refreshToken = 0,
  onBusyChange,
  onScrubbingChange,
}: Props) {
  const [chartMode, setChartMode] = useState<'pie' | 'value'>('pie');
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [ready, setReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedSector, setExpandedSector] = useState<string | null>(null);
  const [holdingsPage, setHoldingsPage] = useState(0);
  const [listSortKey, setListSortKey] = useState<PositionsSortKey>('value');
  const [listSortDir, setListSortDir] = useState<PositionsSortDir>('desc');
  const [listSortOpen, setListSortOpen] = useState(false);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const seenRefreshToken = useRef(refreshToken);

  const hydrate = useCallback(async (options?: { force?: boolean; silent?: boolean }) => {
    const silent = options?.silent === true;
    const force = options?.force === true;
    if (silent) {
      setRefreshing(true);
      onBusyChangeRef.current?.(true);
    }
    try {
      const rows = await loadHoldings();
      if (rows.length === 0) {
        setHoldings([]);
        setHoldingsPage(0);
        return;
      }
      // Show cached SQLite rows immediately, then refresh only stale quotes
      // (or all quotes on pull-to-refresh).
      if (!force) setHoldings(rows);
      const updated = await refreshHoldingQuotes(rows, { force });
      setHoldings(updated);
    } catch {
      // Keep the last saved prices if the host is still waking or a quote fails.
    } finally {
      setReady(true);
      if (silent) {
        setRefreshing(false);
        onBusyChangeRef.current?.(false);
      }
    }
  }, []);

  useEffect(() => {
    if (refreshToken === seenRefreshToken.current) return;
    seenRefreshToken.current = refreshToken;
    void hydrate({ force: true, silent: true });
  }, [hydrate, refreshToken]);

  useEffect(() => {
    void hydrate({ force: false, silent: false });
  }, [hydrate]);

  const slices = useMemo(() => holdingSlices(holdings), [holdings]);
  const sortedSlices = useMemo(
    () => sortHoldingSlices(slices, listSortKey, listSortDir),
    [slices, listSortKey, listSortDir],
  );
  const sectors = useMemo(() => sectorExposures(holdings), [holdings]);
  const total = useMemo(() => portfolioTotal(holdings), [holdings]);
  const liveTotal = useMemo(() => {
    if (holdings.length === 0) return null;
    let sum = 0;
    for (const row of holdings) {
      if (row.price == null || !Number.isFinite(row.price)) return null;
      sum += row.price * row.shares;
    }
    return sum;
  }, [holdings]);
  const chartHoldings = useMemo(
    () => holdings.map((row) => ({ symbol: row.symbol, shares: row.shares })),
    [holdings],
  );

  const holdingsPageCount = Math.max(
    1,
    Math.ceil(sortedSlices.length / HOLDINGS_PAGE_SIZE),
  );
  const safeHoldingsPage = Math.min(holdingsPage, holdingsPageCount - 1);
  const pagedSlices = sortedSlices.slice(
    safeHoldingsPage * HOLDINGS_PAGE_SIZE,
    safeHoldingsPage * HOLDINGS_PAGE_SIZE + HOLDINGS_PAGE_SIZE,
  );

  const onSelectListSort = (key: PositionsSortKey) => {
    const next = applyPositionsSortSelection(listSortKey, listSortDir, key);
    setListSortKey(next.key);
    setListSortDir(next.dir);
  };

  useEffect(() => {
    if (holdingsPage > holdingsPageCount - 1) {
      setHoldingsPage(Math.max(0, holdingsPageCount - 1));
    }
  }, [holdingsPage, holdingsPageCount]);

  const body = (
    <>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <Text style={styles.title}>Current holdings</Text>
            {chartMode === 'value' ? (
              <Text style={styles.titleLead}>
                Compares the total value of the shares you hold today. Not
                profit or loss.
              </Text>
            ) : null}
          </View>
          {ready && holdings.length > 0 ? (
            <Pressable
              onPress={onEdit}
              hitSlop={10}
              style={({ pressed }) => [
                styles.editBtn,
                pressed && styles.pressed,
              ]}
              testID="portfolio-edit-holdings"
            >
              <Text style={styles.editText}>Edit holdings</Text>
            </Pressable>
          ) : null}
        </View>

        {!ready ? (
          <ActivityIndicator
            color={colors.primary}
            style={{ marginTop: space.xxl }}
          />
        ) : holdings.length === 0 ? (
          <View style={styles.empty} testID="portfolio-empty">
            <Text style={styles.emptyTitle}>No holdings yet</Text>
            <Text style={styles.emptyBody}>
              Add a ticker and share count to see your mix and sector exposure.
            </Text>
            <Pressable
              onPress={onEdit}
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && styles.pressed,
              ]}
              testID="portfolio-empty-add"
            >
              <Text style={styles.primaryBtnText}>Add holdings</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.chartFrame}>
            {chartMode === 'pie' ? (
              <PortfolioGrade
                holdings={holdings}
                refreshToken={refreshToken}
              />
            ) : null}
            <View style={styles.chartSwitch}>
              {(
                [
                  { key: 'pie', icon: 'pie-chart' },
                  { key: 'value', icon: 'analytics' },
                ] as const
              ).map((item) => {
                const active = chartMode === item.key;
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => setChartMode(item.key)}
                    accessibilityLabel={item.key === 'pie' ? 'Pie' : 'Value'}
                    hitSlop={4}
                    style={({ pressed }) => [
                      styles.chartSwitchBtn,
                      active && styles.chartSwitchBtnActive,
                      pressed && styles.pressed,
                    ]}
                    testID={`portfolio-chart-${item.key}`}
                  >
                    <Ionicons
                      name={item.icon}
                      size={18}
                      color={active ? colors.primary : colors.textDim}
                    />
                  </Pressable>
                );
              })}
            </View>
            {chartMode === 'value' ? (
              <PortfolioValueChart
                holdings={chartHoldings}
                liveTotal={liveTotal ?? (total > 0 ? total : null)}
                refreshToken={refreshToken}
                onScrubbingChange={onScrubbingChange}
              />
            ) : (
            <View style={styles.card}>
              <PortfolioDonut slices={slices} total={total} currency="USD" />
              <View style={styles.sliceToolbar}>
                <PositionsSortDropdown
                  sortKey={listSortKey}
                  sortDir={listSortDir}
                  open={listSortOpen}
                  onOpenChange={setListSortOpen}
                  onSelect={onSelectListSort}
                  testID="overview-positions-sort"
                />
                {holdingsPageCount > 1 ? (
                  <View style={styles.pageRow}>
                    <Pressable
                      onPress={() =>
                        setHoldingsPage((page) => Math.max(0, page - 1))
                      }
                      disabled={safeHoldingsPage === 0}
                      style={({ pressed }) => [
                        styles.pageBtn,
                        pressed && styles.pressed,
                        safeHoldingsPage === 0 && styles.pageBtnDisabled,
                      ]}
                      testID="holdings-page-prev"
                    >
                      <Ionicons
                        name="chevron-back"
                        size={18}
                        color={
                          safeHoldingsPage === 0
                            ? colors.textDim
                            : colors.primary
                        }
                      />
                    </Pressable>
                    <Text style={styles.pageLabel} testID="holdings-page-label">
                      {safeHoldingsPage + 1} / {holdingsPageCount}
                    </Text>
                    <Pressable
                      onPress={() =>
                        setHoldingsPage((page) =>
                          Math.min(holdingsPageCount - 1, page + 1),
                        )
                      }
                      disabled={safeHoldingsPage >= holdingsPageCount - 1}
                      style={({ pressed }) => [
                        styles.pageBtn,
                        pressed && styles.pressed,
                        safeHoldingsPage >= holdingsPageCount - 1 &&
                          styles.pageBtnDisabled,
                      ]}
                      testID="holdings-page-next"
                    >
                      <Ionicons
                        name="chevron-forward"
                        size={18}
                        color={
                          safeHoldingsPage >= holdingsPageCount - 1
                            ? colors.textDim
                            : colors.primary
                        }
                      />
                    </Pressable>
                  </View>
                ) : null}
              </View>
              <View style={styles.sliceList}>
                {pagedSlices.map((slice) => (
                  <View key={slice.id} style={styles.sliceRow}>
                    <View style={styles.sliceLeft}>
                      <View
                        style={[styles.dot, { backgroundColor: slice.color }]}
                      />
                      <View style={styles.sliceCopy}>
                        <Pressable
                          onPress={() => onOpenTicker(slice.symbol)}
                          hitSlop={6}
                          style={({ pressed }) => pressed && styles.pressed}
                          testID={`slice-ticker-${slice.symbol}`}
                        >
                          <Text style={styles.sliceLabel}>{slice.symbol}</Text>
                        </Pressable>
                        <Text style={styles.sliceShares}>
                          {formatShares(slice.shares)}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.sliceValue}>
                      {formatMoney(slice.value, 'USD')}
                    </Text>
                    <Text style={styles.sliceWeight}>{formatPct(slice.weight)}</Text>
                  </View>
                ))}
              </View>
            </View>
            )}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Where you're most exposed</Text>
              <Text style={styles.sectionLead}>
                Tap a sector to see what feeds it.
              </Text>
              {sectors.map((row) => {
                const open = expandedSector === row.sector;
                const label =
                  row.sector === 'Unknown' ? 'Unknown sector' : row.sector;
                return (
                  <View key={row.sector} style={styles.sectorRow}>
                    <Pressable
                      onPress={() =>
                        setExpandedSector(open ? null : row.sector)
                      }
                      style={({ pressed }) => pressed && styles.pressed}
                      testID={`sector-${row.sector}`}
                    >
                      <View style={styles.sectorHead}>
                        <Text style={styles.sectorName}>{label}</Text>
                        <View style={styles.sectorHeadRight}>
                          <Text style={styles.sectorMeta}>
                            {row.sources} source{row.sources === 1 ? '' : 's'}
                          </Text>
                          <Text style={styles.sectorPct}>
                            {formatPct(row.weight)}
                          </Text>
                          <Ionicons
                            name={open ? 'chevron-up' : 'chevron-down'}
                            size={16}
                            color={colors.textDim}
                          />
                        </View>
                      </View>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            {
                              width: `${Math.max(
                                row.weight * 100,
                                row.weight > 0 ? 2 : 0,
                              )}%`,
                              backgroundColor: row.color,
                            },
                          ]}
                        />
                      </View>
                    </Pressable>

                    {open ? (
                      <View style={styles.feedBox}>
                        {row.feeds.map((feed) => (
                          <View key={feed.id} style={styles.feedRow}>
                            <View
                              style={[
                                styles.feedAccent,
                                { backgroundColor: colors.primary },
                              ]}
                            />
                            <View style={styles.feedCopy}>
                              <Pressable
                                onPress={() => onOpenTicker(feed.symbol)}
                                hitSlop={6}
                                style={({ pressed }) => pressed && styles.pressed}
                                testID={`feed-ticker-${feed.symbol}`}
                              >
                                <Text style={styles.feedSymbol}>{feed.symbol}</Text>
                              </Pressable>
                              <Text style={styles.feedShares}>
                                {formatShares(feed.shares)}
                              </Text>
                            </View>
                            <Text style={styles.feedPct}>
                              {formatPct(feed.weightInSector, 2)}
                            </Text>
                            <Text style={styles.feedValue}>
                              {formatMoney(feed.value, 'USD')}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </>
        )}
    </>
  );

  if (embedded) {
    return (
      <View style={styles.embedded} testID="portfolio-overview-embedded">
        {body}
      </View>
    );
  }

  return (
    <View style={styles.screen} testID="portfolio-overview-screen">
      <View style={styles.topBar}>
        <Pressable
          onPress={onBack}
          hitSlop={10}
          style={({ pressed }) => pressed && styles.pressed}
          testID="portfolio-overview-back"
        >
          <Text style={styles.backText}>‹ Back</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void hydrate({ force: true, silent: true })}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        {body}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  embedded: {
    marginTop: space.lg,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
  backText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 16,
    color: colors.primary,
  },
  chartFrame: {
    position: 'relative',
  },
  chartSwitch: {
    position: 'absolute',
    top: 10,
    right: 10,
    zIndex: 2,
    flexDirection: 'row',
    gap: 6,
  },
  chartSwitchBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chartSwitchBtnActive: {
    backgroundColor: colors.primaryMuted,
    borderColor: colors.primary,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    marginBottom: space.xl,
  },
  editBtn: {
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    backgroundColor: colors.primary,
    flexShrink: 0,
  },
  editText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.black,
  },
  pressed: {
    opacity: 0.75,
  },
  scroll: {
    paddingHorizontal: space.lg,
    paddingBottom: 56,
  },
  titleCopy: {
    flex: 1,
    gap: 4,
  },
  title: {
    fontFamily: fonts.displayBold,
    fontSize: 28,
    color: colors.text,
  },
  titleLead: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
  },
  empty: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space.xl,
    gap: space.md,
  },
  emptyTitle: {
    fontFamily: fonts.display,
    fontSize: 18,
    color: colors.text,
  },
  emptyBody: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.textMuted,
    lineHeight: 20,
  },
  primaryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: 12,
    marginTop: space.sm,
  },
  primaryBtnText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 15,
    color: colors.black,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space.lg,
    marginBottom: space.lg,
  },
  sliceToolbar: {
    marginTop: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    zIndex: 4,
  },
  sliceList: {
    gap: space.sm,
    marginTop: space.md,
  },
  pageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space.md,
    marginLeft: 'auto',
  },
  pageBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  pageBtnDisabled: {
    opacity: 0.45,
  },
  pageLabel: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.textMuted,
    minWidth: 48,
    textAlign: 'center',
  },
  sliceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  sliceLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  sliceCopy: {
    flex: 1,
    gap: 2,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  sliceLabel: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.primary,
  },
  sliceShares: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
  },
  sliceValue: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.textMuted,
    minWidth: 72,
    textAlign: 'right',
  },
  sliceWeight: {
    fontFamily: fonts.monoBold,
    fontSize: 13,
    color: colors.text,
    minWidth: 52,
    textAlign: 'right',
  },
  sectionTitle: {
    fontFamily: fonts.display,
    fontSize: 18,
    color: colors.text,
    marginBottom: 4,
  },
  sectionLead: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
    marginBottom: space.lg,
  },
  sectorRow: {
    marginBottom: space.md,
  },
  sectorHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.md,
    marginBottom: 6,
  },
  sectorName: {
    flex: 1,
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.text,
  },
  sectorHeadRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectorMeta: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
  },
  sectorPct: {
    fontFamily: fonts.monoBold,
    fontSize: 13,
    color: colors.text,
  },
  barTrack: {
    height: 10,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceElevated,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.full,
  },
  feedBox: {
    marginTop: space.md,
    backgroundColor: colors.surfaceElevated,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
  },
  feedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: 4,
  },
  feedAccent: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
  },
  feedCopy: {
    flex: 1,
    gap: 2,
  },
  feedSymbol: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.primary,
  },
  feedShares: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.textDim,
  },
  feedPct: {
    fontFamily: fonts.monoBold,
    fontSize: 12,
    color: colors.text,
    minWidth: 58,
    textAlign: 'right',
  },
  feedValue: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.textMuted,
    minWidth: 64,
    textAlign: 'right',
  },
});
