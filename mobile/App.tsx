import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  useFonts,
  Outfit_600SemiBold,
  Outfit_700Bold,
} from '@expo-google-fonts/outfit';
import {
  IBMPlexSans_400Regular,
  IBMPlexSans_500Medium,
} from '@expo-google-fonts/ibm-plex-sans';
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_700Bold,
} from '@expo-google-fonts/jetbrains-mono';

import {
  API_WAKE_LINES,
  API_WAKE_MESSAGE,
  analyzeTicker,
  ensureApiAwake,
  isApiWakeError,
  keepApiWarm,
  searchTickers,
} from './src/api/client';
import type { AnalyzeResponse, SearchResult } from './src/api/types';
import { SnapshotStrip } from './src/components/SnapshotStrip';
import { ScoreCard } from './src/components/ScoreCard';
import { TickerSuggestions } from './src/components/TickerSuggestions';
import { VerdictPanel } from './src/components/VerdictPanel';
import { OtherAppsLink } from './src/components/OtherAppsLink';
import { OtherAppsScreen } from './src/components/OtherAppsScreen';
import { HelpLink } from './src/components/HelpLink';
import { HelpScreen } from './src/components/HelpScreen';
import { ForceUpdateGate } from './src/components/ForceUpdateGate';
import { PortfolioOverviewScreen } from './src/components/PortfolioOverviewScreen';
import { PortfolioHoldingsScreen } from './src/components/PortfolioHoldingsScreen';
import { PriceChart } from './src/components/PriceChart';
import { formatMoney, formatShares, holdingValue } from './src/portfolio/math';
import { loadHoldings } from './src/portfolio/storage';
import type { Holding, HoldingsPrefill } from './src/portfolio/types';
import { colors, fonts, radius, space } from './src/theme/colors';
import { sanitizeSearchQuery } from './src/utils/ticker';

const SEARCH_DEBOUNCE_MS = 450;
const SEARCH_MIN_CHARS = 2;

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const FONT_WAIT_MS = 4000;

export default function App() {
  const [fontsLoaded] = useFonts({
    Outfit_600SemiBold,
    Outfit_700Bold,
    IBMPlexSans_400Regular,
    IBMPlexSans_500Medium,
    JetBrainsMono_400Regular,
    JetBrainsMono_700Bold,
  });
  const [fontWaitDone, setFontWaitDone] = useState(false);

  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AnalyzeResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [chartNonce, setChartNonce] = useState(0);
  const [chartScrubbing, setChartScrubbing] = useState(false);
  const [holdingDraft, setHoldingDraft] = useState<HoldingsPrefill | null>(
    null,
  );
  const [ownedHolding, setOwnedHolding] = useState<Holding | null>(null);
  const [holdingsReturn, setHoldingsReturn] = useState<'home' | 'portfolio'>(
    'home',
  );
  const [portfolioRefreshToken, setPortfolioRefreshToken] = useState(0);
  const [portfolioRefreshing, setPortfolioRefreshing] = useState(false);
  const [screen, setScreen] = useState<
    'home' | 'other-apps' | 'help' | 'portfolio' | 'portfolio-edit'
  >('home');
  const [apiReady, setApiReady] = useState(false);
  const [showWakeUi, setShowWakeUi] = useState(false);
  const [wakeLineIndex, setWakeLineIndex] = useState(0);

  useEffect(() => {
    if (screen !== 'home') setChartScrubbing(false);
  }, [screen]);

  // Wake Render only if sleeping. If already up, skip the fun spinner and open home.
  useEffect(() => {
    const controller = new AbortController();
    const slowTimer = setTimeout(() => {
      if (!controller.signal.aborted) setShowWakeUi(true);
    }, 400);
    void ensureApiAwake(controller.signal)
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
      })
      .finally(() => {
        clearTimeout(slowTimer);
        if (!controller.signal.aborted) {
          setShowWakeUi(false);
          setApiReady(true);
        }
      });
    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, []);

  // On resume, start a silent wake if the host slept. No interval keep-alive,
  // so an idle open app does not burn free instance hours.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void keepApiWarm();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if ((!showWakeUi || apiReady) && !loading) return;
    const timer = setInterval(() => {
      setWakeLineIndex((i) => (i + 1) % API_WAKE_LINES.length);
    }, 2800);
    return () => clearInterval(timer);
  }, [showWakeUi, apiReady, loading]);

  useEffect(() => {
    if (screen !== 'home' || !data?.ticker) {
      if (!data?.ticker) setOwnedHolding(null);
      return;
    }
    let alive = true;
    const symbol = data.ticker.toUpperCase();
    void loadHoldings().then((rows) => {
      if (!alive) return;
      setOwnedHolding(
        rows.find((row) => row.symbol.toUpperCase() === symbol) ?? null,
      );
    });
    return () => {
      alive = false;
    };
  }, [screen, data?.ticker]);
  const searchAbort = useRef<AbortController | null>(null);
  const analyzeAbort = useRef<AbortController | null>(null);

  // Don't block forever if font loading stalls on device
  useEffect(() => {
    const t = setTimeout(() => setFontWaitDone(true), FONT_WAIT_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (fontsLoaded || fontWaitDone) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [fontsLoaded, fontWaitDone]);

  const runAnalyze = useCallback(
    async (symbol: string, options?: { refresh?: boolean; silent?: boolean }) => {
      const silent = options?.silent === true;
      const refresh = options?.refresh === true;
      analyzeAbort.current?.abort();
      const controller = new AbortController();
      analyzeAbort.current = controller;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setSuggestions([]);
      }
      setError(null);
      try {
        // If the host fell asleep mid-session, wake it instead of flashing an error.
        await ensureApiAwake(controller.signal);
        if (controller.signal.aborted) return;
        const result = await analyzeTicker(symbol, controller.signal, { refresh });
        if (controller.signal.aborted) return;
        setData(result);
        if (refresh) setChartNonce((n) => n + 1);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        const message =
          err instanceof Error ? err.message : 'Something went wrong';
        if (!silent) {
          setData(null);
        }
        setError(isApiWakeError(message) ? API_WAKE_MESSAGE : message);
      } finally {
        if (!controller.signal.aborted) {
          if (silent) {
            setRefreshing(false);
          } else {
            setLoading(false);
          }
        }
      }
    },
    [],
  );

  const onPullRefresh = useCallback(() => {
    if (!selectedSymbol || loading || refreshing) return;
    void runAnalyze(selectedSymbol, { refresh: true, silent: true });
  }, [loading, refreshing, runAnalyze, selectedSymbol]);

  const openTickerFromPortfolio = useCallback(
    (symbol: string) => {
      const ticker = symbol.trim().toUpperCase();
      if (!ticker) return;
      Keyboard.dismiss();
      searchAbort.current?.abort();
      setScreen('home');
      setQuery(ticker);
      setSelectedSymbol(ticker);
      setSuggestions([]);
      setFocused(false);
      void runAnalyze(ticker, { refresh: true });
    },
    [runAnalyze],
  );

  const clearSearch = () => {
    searchAbort.current?.abort();
    analyzeAbort.current?.abort();
    setQuery('');
    setSelectedSymbol(null);
    setData(null);
    setError(null);
    setSuggestions([]);
    setSearching(false);
    setLoading(false);
    setRefreshing(false);
  };

  const onChangeQuery = (value: string) => {
    const next = sanitizeSearchQuery(value);
    setQuery(next);
    setSelectedSymbol(null);
    setData(null);
    setError(null);
    if (!next.trim()) {
      searchAbort.current?.abort();
      setSuggestions([]);
      setSearching(false);
    }
  };

  const onSelectResult = (item: SearchResult) => {
    Keyboard.dismiss();
    searchAbort.current?.abort();
    setQuery(item.symbol);
    setSelectedSymbol(item.symbol);
    setSuggestions([]);
    setFocused(false);
    void runAnalyze(item.symbol);
  };

  const onHoldingsFromResults = useCallback(() => {
    if (!data) return;
    Keyboard.dismiss();
    setHoldingDraft({
      symbol: data.ticker,
      name: data.snapshot.name ?? data.ticker,
      sector: data.snapshot.sector,
      editingId: ownedHolding?.id ?? null,
      shares: ownedHolding?.shares ?? null,
    });
    setHoldingsReturn('home');
    setScreen('portfolio-edit');
  }, [data, ownedHolding]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < SEARCH_MIN_CHARS || selectedSymbol) {
      setSearching(false);
      return;
    }

    const handle = setTimeout(() => {
      searchAbort.current?.abort();
      const controller = new AbortController();
      searchAbort.current = controller;
      setSearching(true);
      void searchTickers(trimmed, controller.signal)
        .then((results) => {
          if (controller.signal.aborted) return;
          setSuggestions(results);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          if (err instanceof Error && err.name === 'AbortError') return;
          setSuggestions([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearching(false);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(handle);
    };
  }, [query, selectedSymbol]);

  if (!fontsLoaded && !fontWaitDone) {
    return null;
  }

  const showSuggestions =
    !selectedSymbol &&
    query.trim().length >= SEARCH_MIN_CHARS &&
    (searching || suggestions.length > 0);
  const wakeCopy = API_WAKE_LINES[wakeLineIndex] ?? API_WAKE_LINES[0];
  // Only block with the fun spinner when the host is actually slow/cold.
  const blockingOnWake = showWakeUi && !apiReady;

  return (
    <SafeAreaProvider>
      <ForceUpdateGate />
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <StatusBar style="light" />
        {blockingOnWake ? (
          <View style={styles.wakeScreen} testID="api-wake-screen">
            <Image
              source={require('./assets/logo-96.png')}
              style={styles.wakeLogo}
              resizeMode="cover"
            />
            <ActivityIndicator color={colors.primary} size="large" />
            <Text style={styles.wakeTitle}>Hang tight, markets incoming</Text>
            <Text style={styles.wakeLine}>{wakeCopy}</Text>
            <Text style={styles.wakeHint}>
              Market data from Finnhub & Yahoo Finance
            </Text>
          </View>
        ) : screen === 'other-apps' ? (
          <OtherAppsScreen onBack={() => setScreen('home')} />
        ) : screen === 'help' ? (
          <HelpScreen onBack={() => setScreen('home')} />
        ) : screen === 'portfolio-edit' ? (
          <PortfolioHoldingsScreen
            onBack={() => {
              setHoldingDraft(null);
              setScreen(holdingsReturn);
            }}
            onDone={() => {
              setHoldingDraft(null);
              setScreen('home');
            }}
            onOpenTicker={openTickerFromPortfolio}
            initialPick={holdingDraft}
            onConsumedInitialPick={() => setHoldingDraft(null)}
          />
        ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!chartScrubbing}
          refreshControl={
            <RefreshControl
              refreshing={selectedSymbol ? refreshing : portfolioRefreshing}
              onRefresh={() => {
                if (selectedSymbol) {
                  onPullRefresh();
                  return;
                }
                setPortfolioRefreshToken((token) => token + 1);
              }}
              tintColor={colors.primary}
              colors={[colors.primary]}
              progressBackgroundColor={colors.surface}
            />
          }
          testID="home-scroll"
        >
          <View style={styles.header}>
            <Image
              source={require('./assets/logo-96.png')}
              style={styles.logo}
              resizeMode="cover"
              testID="logo-tile"
            />
            <View style={styles.headerText}>
              <Text style={styles.appName}>LyveeInvest Analyzer</Text>
              <View style={styles.sourceRow}>
                <View style={styles.sourceDot} />
                <Text style={styles.sourceText}>
                  Market data from Finnhub & Yahoo Finance
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.menuLinks}>
            <HelpLink onPress={() => setScreen('help')} />
            <OtherAppsLink onPress={() => setScreen('other-apps')} />
          </View>

          <View
            style={[styles.searchShell, focused && styles.searchShellFocused]}
          >
            <TextInput
              value={query}
              onChangeText={onChangeQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder="Ticker or Name"
              placeholderTextColor={colors.textDim}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={48}
              style={styles.searchInput}
              testID="ticker-input"
            />
            {query.length > 0 ? (
              <Pressable
                onPress={clearSearch}
                style={styles.clearBtn}
                hitSlop={10}
                testID="clear-search"
              >
                <Text style={styles.clearText}>✕</Text>
              </Pressable>
            ) : null}
          </View>

          {!selectedSymbol ? (
            <Text style={styles.helper} testID="helper-line">
              {query.trim().length === 0
                ? 'Find a stock to get scores and a verdict'
                : query.trim().length < SEARCH_MIN_CHARS
                  ? 'Type at least 2 characters'
                  : 'Tap a match to analyze'}
            </Text>
          ) : null}

          {showSuggestions ? (
            <TickerSuggestions
              results={suggestions}
              loading={searching && suggestions.length === 0}
              onSelect={onSelectResult}
            />
          ) : null}

          {!selectedSymbol &&
          query.trim().length > 0 &&
          !searching &&
          suggestions.length === 0 ? (
            <View style={styles.emptySearch} testID="search-empty">
              <Text style={styles.emptySearchTitle}>No matches</Text>
              <Text style={styles.emptySearchText}>
                Try another ticker or company name
              </Text>
            </View>
          ) : null}

          {!selectedSymbol ? (
            <PortfolioOverviewScreen
              embedded
              refreshToken={portfolioRefreshToken}
              onBusyChange={setPortfolioRefreshing}
              onScrubbingChange={setChartScrubbing}
              onEdit={() => {
                setHoldingDraft(null);
                setHoldingsReturn('home');
                setScreen('portfolio-edit');
              }}
              onOpenTicker={openTickerFromPortfolio}
            />
          ) : null}

          {loading ? (
            <View style={styles.statusBox} testID="loading-state">
              <ActivityIndicator color={colors.primary} />
              <View style={styles.statusCopy}>
                <Text style={styles.statusTitle}>Loading analysis</Text>
                <Text style={styles.statusText}>{wakeCopy}</Text>
              </View>
            </View>
          ) : null}

          {error && isApiWakeError(error) ? (
            <View style={styles.statusBox} testID="wake-retry-state">
              <ActivityIndicator color={colors.primary} />
              <View style={styles.statusCopy}>
                <Text style={styles.statusTitle}>Refreshing market data</Text>
                <Text style={styles.statusText}>{wakeCopy}</Text>
              </View>
              <Pressable
                onPress={() => selectedSymbol && void runAnalyze(selectedSymbol)}
                style={styles.retryBtn}
                testID="retry-button"
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : null}

          {error && !isApiWakeError(error) ? (
            <View style={styles.errorBox} testID="error-state">
              <Text style={styles.errorTitle}>Couldn’t load data</Text>
              <Text style={styles.errorText}>{error}</Text>
              <Pressable
                onPress={() => selectedSymbol && void runAnalyze(selectedSymbol)}
                style={styles.retryBtn}
                testID="retry-button"
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : null}

          {data && !error ? (
            <View style={styles.results}>
              <View style={styles.companyCard}>
                <View style={styles.companyRow}>
                  <View style={styles.companyCopy}>
                    <Text style={styles.tickerBadge}>{data.ticker}</Text>
                    {data.snapshot.name ? (
                      <Text style={styles.companyName}>
                        {data.snapshot.name}
                      </Text>
                    ) : null}
                    {data.snapshot.sector_industry_display ? (
                      <Text style={styles.companyMeta}>
                        {data.snapshot.sector_industry_display}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.holdingActions}>
                    <Pressable
                      onPress={onHoldingsFromResults}
                      style={({ pressed }) => [
                        styles.addHoldingBtn,
                        pressed && styles.addHoldingBtnPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={
                        ownedHolding
                          ? `Edit ${data.ticker} holdings`
                          : `Add ${data.ticker} to holdings`
                      }
                      testID="add-holding-from-results"
                    >
                      <Text style={styles.addHoldingText}>
                        {ownedHolding ? 'Edit holdings' : 'Add to holdings'}
                      </Text>
                    </Pressable>
                    {ownedHolding ? (
                      <View style={styles.ownedHolding} testID="owned-holding">
                        <Text style={styles.ownedShares}>
                          {formatShares(ownedHolding.shares)}
                        </Text>
                        <Text style={styles.ownedValue}>
                          {formatMoney(
                            holdingValue({
                              ...ownedHolding,
                              price:
                                data.snapshot.price ?? ownedHolding.price,
                            }),
                          )}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>

              <Text style={styles.sectionLabel}>Price chart</Text>
              <PriceChart
                key={data.ticker}
                ticker={data.ticker}
                currentPrice={data.snapshot.price}
                refreshToken={chartNonce}
                onScrubbingChange={setChartScrubbing}
              />

              <Text style={[styles.sectionLabel, styles.sectionSpaced]}>
                Market snapshot
              </Text>
              <SnapshotStrip snapshot={data.snapshot} />

              <Text style={[styles.sectionLabel, styles.sectionSpaced]}>
                Score breakdown
              </Text>
              <ScoreCard index="01" block={data.scores.asymmetry} />
              <ScoreCard index="02" block={data.scores.valuation} />
              <ScoreCard index="03" block={data.scores.risk} />

              <Text style={[styles.sectionLabel, styles.sectionSpaced]}>Verdict</Text>
              <VerdictPanel data={data} />
              <Pressable
                onPress={() => setScreen('help')}
                style={({ pressed }) => [
                  styles.inlineHelp,
                  pressed && styles.inlineHelpPressed,
                ]}
                testID="help-from-results"
              >
                <Text style={styles.inlineHelpText}>How scores work ›</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  wakeScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    gap: space.md,
  },
  wakeLogo: {
    width: 72,
    height: 72,
    borderRadius: radius.md,
    marginBottom: space.sm,
  },
  wakeTitle: {
    fontFamily: fonts.displayBold,
    fontSize: 22,
    color: colors.text,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  wakeLine: {
    fontFamily: fonts.body,
    fontSize: 15,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 22,
    minHeight: 44,
  },
  wakeHint: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
    textAlign: 'center',
    marginTop: space.sm,
  },
  scroll: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: 56,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginBottom: space.sm,
  },
  menuLinks: {
    gap: space.sm,
    marginBottom: space.lg,
  },
  logo: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  headerText: {
    flex: 1,
    gap: 4,
  },
  appName: {
    fontFamily: fonts.displayBold,
    fontSize: 22,
    color: colors.text,
    letterSpacing: -0.3,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sourceDot: {
    width: 6,
    height: 6,
    borderRadius: 6,
    backgroundColor: colors.primary,
  },
  sourceText: {
    flex: 1,
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textMuted,
  },
  searchShell: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    minHeight: 56,
  },
  searchShellFocused: {
    borderColor: colors.primary,
    backgroundColor: colors.surfaceElevated,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.display,
    fontSize: 20,
    color: colors.text,
    paddingVertical: space.md,
  },
  clearBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearText: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.textMuted,
  },
  helper: {
    marginTop: space.md,
    marginBottom: space.sm,
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textDim,
  },
  emptySearch: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space.lg,
    marginTop: space.sm,
  },
  emptySearchTitle: {
    fontFamily: fonts.bodyMedium,
    fontSize: 15,
    color: colors.text,
    marginBottom: 4,
  },
  emptySearchText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
  },
  statusBox: {
    marginTop: space.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  statusCopy: {
    flex: 1,
    gap: 2,
  },
  statusTitle: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.text,
  },
  statusText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
  },
  errorBox: {
    marginTop: space.md,
    backgroundColor: colors.warningMuted,
    borderWidth: 1,
    borderColor: colors.warning,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
  },
  errorTitle: {
    fontFamily: fonts.bodyMedium,
    fontSize: 15,
    color: colors.warning,
  },
  errorText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
    lineHeight: 19,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    marginTop: space.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  retryText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.text,
  },
  emptyState: {
    marginTop: space.xxl,
    alignItems: 'center',
    paddingHorizontal: space.md,
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: radius.lg,
    backgroundColor: colors.primaryMuted,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.lg,
  },
  emptyIconText: {
    fontFamily: fonts.monoBold,
    fontSize: 20,
    color: colors.primary,
  },
  emptyTitle: {
    fontFamily: fonts.display,
    fontSize: 22,
    color: colors.text,
    marginBottom: space.sm,
    textAlign: 'center',
  },
  emptyBody: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 21,
    maxWidth: 300,
  },
  results: {
    marginTop: space.xl,
    gap: 0,
  },
  companyCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space.lg,
    marginBottom: space.lg,
  },
  companyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  companyCopy: {
    flex: 1,
    minWidth: 0,
  },
  tickerBadge: {
    fontFamily: fonts.monoBold,
    fontSize: 28,
    letterSpacing: 1,
    color: colors.primary,
  },
  companyName: {
    fontFamily: fonts.display,
    fontSize: 18,
    color: colors.text,
    marginTop: 6,
  },
  companyMeta: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textDim,
    marginTop: 4,
  },
  holdingActions: {
    alignItems: 'flex-end',
    gap: 6,
    maxWidth: '46%',
  },
  ownedHolding: {
    alignItems: 'flex-end',
    gap: 2,
  },
  ownedShares: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textMuted,
    textAlign: 'right',
  },
  ownedValue: {
    fontFamily: fonts.monoBold,
    fontSize: 13,
    color: colors.primary,
    textAlign: 'right',
  },
  addHoldingBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryMuted,
  },
  addHoldingBtnPressed: {
    opacity: 0.75,
  },
  addHoldingText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.primary,
  },
  sectionLabel: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.textMuted,
    marginBottom: space.md,
    marginTop: space.sm,
  },
  sectionSpaced: {
    marginTop: space.xl,
  },
  inlineHelp: {
    marginTop: space.md,
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  inlineHelpPressed: {
    opacity: 0.7,
  },
  inlineHelpText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.primary,
  },
});
