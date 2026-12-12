import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import { fetchChart, type ChartRange, type ChartResponse } from '../api/client';
import { colors, fonts, radius, space } from '../theme/colors';

const RANGES: Array<{ key: ChartRange; label: string }> = [
  { key: '1d', label: '1D' },
  { key: '1w', label: '1W' },
  { key: '1m', label: '1M' },
  { key: '3m', label: '3M' },
  { key: '1y', label: '1Y' },
  { key: '5y', label: '5Y' },
  { key: 'all', label: 'ALL' },
];

const COMPARE_AGO: Record<ChartRange, string> = {
  '1d': '24h ago',
  '1w': '1 week ago',
  '1m': '1 month ago',
  '3m': '3 months ago',
  '1y': '1 year ago',
  '5y': '5 years ago',
  all: 'the beginning',
};

const CHART_HEIGHT = 180;
const Y_AXIS_WIDTH = 52;
const X_AXIS_HEIGHT = 22;
const PAD_Y = 10;

type ChartPoint = { t: number; close: number };
type Coord = { x: number; y: number; t: number; close: number };

type Props = {
  ticker?: string;
  /** Live quote or live portfolio total appended as the latest point. */
  currentPrice?: number | null;
  refreshToken?: number;
  /** Parent can disable ScrollView while scrubbing so the drag doesn't die. */
  onScrubbingChange?: (scrubbing: boolean) => void;
  /** When set, loads this series instead of a single ticker. */
  seriesKey?: string;
  loadChart?: (
    range: ChartRange,
    signal: AbortSignal,
    refresh: boolean,
  ) => Promise<ChartResponse>;
  testID?: string;
  /** Scrub label is the date and year, plus the time on intraday bars. */
  dateOnlyScrub?: boolean;
  /** Keep the percent, and name the range baseline (ago at rest, between dates while scrubbing). */
  compareToStart?: boolean;
  /** Leave room at the top right for a control sitting on the chart. */
  headerInset?: boolean;
};

function formatMoney(value: number): string {
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : 2;
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function formatAxisPrice(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
  }
  if (abs >= 1000) {
    return `$${(value / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  }
  return `$${value.toFixed(abs >= 100 ? 0 : 2)}`;
}

function formatAxisDate(ms: number, range: ChartRange): string {
  const d = new Date(ms);
  if (range === '1d') {
    return d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  if (range === '1w' || range === '1m' || range === '3m') {
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  if (range === '1y') {
    return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

/** Midnight America/New_York for the ET calendar day of `nowMs`. */
function etMidnightMs(nowMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  // Guess UTC for that civil date at 00:00 ET, then correct the offset.
  let utc = Date.UTC(year, month - 1, day, 5, 0, 0);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  for (let i = 0; i < 3; i += 1) {
    const got = fmt.formatToParts(new Date(utc));
    const g = (type: string) =>
      Number(got.find((part) => part.type === type)?.value);
    const desired = Date.UTC(year, month - 1, day, 0, 0);
    const actual = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
    utc += desired - actual;
  }
  return utc;
}

function formatScrubDate(
  ms: number,
  range: ChartRange,
  dateOnly = false,
): string {
  const d = new Date(ms);
  if (dateOnly) {
    const marketClock = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(d);
    const dailyBar = marketClock === '00:00';
    const date = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: dailyBar ? 'America/New_York' : undefined,
    });
    if (dailyBar) return date;
    const time = d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
    return `${date}, ${time}`;
  }
  if (range === '1d') {
    return d.toLocaleString('en-US', {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  if (range === 'all' || range === '5y') {
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / (count - 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / pow;
  const step =
    (normalized <= 1.5 ? 1 : normalized <= 3 ? 2 : normalized <= 7 ? 5 : 10) *
    pow;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.01; v += step) {
    ticks.push(v);
    if (ticks.length >= count + 1) break;
  }
  if (ticks.length < 2) return [min, max];
  return ticks;
}

function buildGeometry(
  points: ChartPoint[],
  width: number,
  height: number,
): { line: string; area: string; coords: Coord[]; min: number; max: number } {
  const closes = points.map((p) => p.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const stepX = points.length > 1 ? width / (points.length - 1) : width;

  const coords = points.map((p, i) => {
    const x = i * stepX;
    const y = PAD_Y + (1 - (p.close - min) / span) * (height - PAD_Y * 2);
    return { x, y, t: p.t, close: p.close };
  });

  const line = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
    .join(' ');
  const area = `${line} L ${width.toFixed(2)} ${height.toFixed(2)} L 0 ${height.toFixed(2)} Z`;
  return { line, area, coords, min, max };
}

export function PriceChart({
  ticker,
  currentPrice = null,
  refreshToken = 0,
  onScrubbingChange,
  seriesKey,
  loadChart,
  testID = 'price-chart',
  dateOnlyScrub = false,
  compareToStart = false,
  headerInset = false,
}: Props) {
  const [range, setRange] = useState<ChartRange>('1d');
  const [plotWidth, setPlotWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chart, setChart] = useState<ChartResponse | null>(null);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const lastRefreshToken = useRef(refreshToken);
  const plotRef = useRef<View>(null);
  const plotPageX = useRef(0);
  const plotWidthRef = useRef(0);
  const coordsLenRef = useRef(0);
  const onScrubbingChangeRef = useRef(onScrubbingChange);
  onScrubbingChangeRef.current = onScrubbingChange;

  useEffect(() => {
    return () => {
      onScrubbingChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const forceRefresh = refreshToken !== lastRefreshToken.current;
    lastRefreshToken.current = refreshToken;
    setLoading(true);
    setError(null);
    setScrubIndex(null);
    onScrubbingChangeRef.current?.(false);
    const request = loadChart
      ? loadChart(range, controller.signal, forceRefresh)
      : ticker
        ? fetchChart(ticker, range, controller.signal, { refresh: forceRefresh })
        : Promise.reject(new Error('Chart unavailable'));
    void request
      .then((body) => {
        if (!alive) return;
        setChart(body);
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        setChart(null);
        setError(err instanceof Error ? err.message : 'Chart unavailable');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [ticker, range, refreshToken, seriesKey, loadChart]);

  const series = useMemo(() => {
    if (!chart || chart.points.length < 2) return null;
    const live =
      currentPrice != null && Number.isFinite(currentPrice)
        ? currentPrice
        : null;
    if (live == null) return chart.points;
    const points = chart.points;
    const last = points[points.length - 1];
    const now = Date.now();
    const ageMs = now - last.t;
    // Intraday: only invent "now" while the last bar is still fresh.
    // After the close, keep the market bar's timestamp.
    if (ageMs <= 20 * 60 * 1000) {
      return [...points, { t: now, close: live }];
    }
    // Weekly/daily ranges often end days before today (Yahoo week bars).
    // Pin the live spot on today's market date (midnight ET), not wall-clock
    // 11pm, so scrubbing shows Dec 11, 2026 instead of 11:24 PM.
    if (ageMs > 24 * 60 * 60 * 1000) {
      return [...points, { t: etMidnightMs(now), close: live }];
    }
    return [...points.slice(0, -1), { t: last.t, close: live }];
  }, [chart, currentPrice]);

  const geometry = useMemo(() => {
    if (!series || plotWidth <= 0) return null;
    return buildGeometry(series, plotWidth, CHART_HEIGHT);
  }, [series, plotWidth]);

  plotWidthRef.current = plotWidth;
  coordsLenRef.current = geometry?.coords.length ?? 0;

  const scrubPoint =
    scrubIndex != null && geometry != null
      ? geometry.coords[scrubIndex] ?? null
      : null;

  const baseline = chart?.first ?? null;
  const seriesClose = series?.[series.length - 1]?.close ?? null;
  // Spot value (live quote / portfolio total) stays fixed across range taps.
  // Only scrubbing should change the headline number.
  const spotClose =
    currentPrice != null && Number.isFinite(currentPrice)
      ? currentPrice
      : null;
  const displayClose = scrubPoint?.close ?? spotClose ?? seriesClose;
  const change =
    displayClose != null && baseline != null && baseline !== 0
      ? displayClose - baseline
      : null;
  const changePct =
    change != null && baseline != null && baseline !== 0
      ? (change / baseline) * 100
      : null;
  const up = (change ?? 0) >= 0;
  // Chart color follows the spot-vs-range result, not the scrubbed point.
  const colorClose = spotClose ?? seriesClose;
  const liveUp =
    colorClose != null && baseline != null ? colorClose - baseline >= 0 : up;
  const stroke = liveUp ? colors.primary : colors.risk;

  const yTicks = useMemo(() => {
    if (!geometry) return [];
    return niceTicks(geometry.min, geometry.max, 4);
  }, [geometry]);

  const xTicks = useMemo(() => {
    if (!geometry || geometry.coords.length < 2) return [];
    const coords = geometry.coords;
    const last = coords.length - 1;
    const idxs = [0, Math.round(last / 3), Math.round((2 * last) / 3), last];
    const seen = new Set<number>();
    return idxs
      .filter((i) => {
        if (seen.has(i)) return false;
        seen.add(i);
        return true;
      })
      .map((i) => ({
        x: coords[i].x,
        label: formatAxisDate(coords[i].t, range),
        align: i === 0 ? 'left' : i === last ? 'right' : 'center',
      }));
  }, [geometry, range]);

  const onPlotLayout = (event: LayoutChangeEvent) => {
    setPlotWidth(event.nativeEvent.layout.width);
    plotRef.current?.measureInWindow((x) => {
      plotPageX.current = x;
    });
  };

  const indexFromPageX = (pageX: number) => {
    const width = plotWidthRef.current;
    const n = coordsLenRef.current;
    if (width <= 0 || n <= 0) return 0;
    const localX = pageX - plotPageX.current;
    const step = n > 1 ? width / (n - 1) : width;
    const idx = Math.round(Math.max(0, Math.min(width, localX)) / step);
    return Math.max(0, Math.min(n - 1, idx));
  };

  const endScrub = () => {
    setScrubIndex(null);
    onScrubbingChangeRef.current?.(false);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        // Keep the drag even if ScrollView asks to take over.
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (event) => {
          plotRef.current?.measureInWindow((x) => {
            plotPageX.current = x;
          });
          onScrubbingChangeRef.current?.(true);
          setScrubIndex(indexFromPageX(event.nativeEvent.pageX));
        },
        onPanResponderMove: (event) => {
          setScrubIndex(indexFromPageX(event.nativeEvent.pageX));
        },
        onPanResponderRelease: endScrub,
        onPanResponderTerminate: endScrub,
      }),
    [],
  );

  const priceLabel =
    displayClose != null ? formatMoney(displayClose) : '—';
  const changeText =
    change == null
      ? ''
      : `${up ? '+' : '-'}$${Math.abs(change).toLocaleString('en-US', {
          minimumFractionDigits: Math.abs(change) >= 1000 ? 0 : 2,
          maximumFractionDigits: Math.abs(change) >= 1000 ? 0 : 2,
        })}`;
  const changeLabel =
    change != null && changePct != null
      ? `${changeText} (${up ? '+' : ''}${changePct.toFixed(2)}%)`
      : ' ';
  const scrubDateLabel =
    scrubPoint != null
      ? formatScrubDate(scrubPoint.t, range, dateOnlyScrub)
      : null;
  const comparePhrase = (() => {
    if (!compareToStart || change == null || changePct == null) return null;
    if (scrubPoint != null && chart?.points[0] != null) {
      const startMs = chart.points[0].t;
      const endMs = scrubPoint.t;
      let start = formatScrubDate(startMs, range, true);
      let end = formatScrubDate(endMs, range, true);
      // Drop the year only when the label also has a clock time, to keep
      // "between … and …" on one line. Date-only ranges keep the year.
      const hasTime = (label: string) => /\d:\d{2}/.test(label);
      if (
        hasTime(start) &&
        hasTime(end) &&
        new Date(startMs).getFullYear() === new Date(endMs).getFullYear()
      ) {
        start = start.replace(/, \d{4}/, '');
        end = end.replace(/, \d{4}/, '');
      }
      return `between ${start} and ${end}`;
    }
    return `compared to ${COMPARE_AGO[range]}`;
  })();

  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.header}>
        <View style={headerInset ? styles.headerInset : null}>
          <Text style={styles.price}>{priceLabel}</Text>
          <Text
            style={[
              styles.change,
              { color: up ? colors.primary : colors.risk },
            ]}
          >
            {changeLabel}
          </Text>
        </View>
        {comparePhrase ? (
          <Text style={styles.compareTo} numberOfLines={1}>
            {comparePhrase}
          </Text>
        ) : null}
        {scrubDateLabel && !compareToStart ? (
          <Text style={styles.scrubDate}>{scrubDateLabel}</Text>
        ) : null}
      </View>

      <View style={styles.chartRow}>
        <View style={styles.plotColumn}>
          <View
            ref={plotRef}
            style={styles.chartBox}
            onLayout={onPlotLayout}
            {...panResponder.panHandlers}
          >
            {loading ? (
              <View style={styles.center}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : error ? (
              <View style={styles.center}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : geometry && plotWidth > 0 ? (
              <Svg width={plotWidth} height={CHART_HEIGHT}>
                <Defs>
                  <LinearGradient id={`${testID}-fill`} x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={stroke} stopOpacity={0.28} />
                    <Stop offset="1" stopColor={stroke} stopOpacity={0.02} />
                  </LinearGradient>
                </Defs>
                {yTicks.map((tick) => {
                  const span = geometry.max - geometry.min || 1;
                  const y =
                    PAD_Y +
                    (1 - (tick - geometry.min) / span) *
                      (CHART_HEIGHT - PAD_Y * 2);
                  return (
                    <Line
                      key={`grid-${tick}`}
                      x1={0}
                      y1={y}
                      x2={plotWidth}
                      y2={y}
                      stroke={colors.border}
                      strokeWidth={1}
                      strokeDasharray="4 6"
                    />
                  );
                })}
                <Path d={geometry.area} fill={`url(#${testID}-fill)`} />
                <Path
                  d={geometry.line}
                  stroke={stroke}
                  strokeWidth={2}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {scrubPoint ? (
                  <>
                    <Line
                      x1={scrubPoint.x}
                      y1={0}
                      x2={scrubPoint.x}
                      y2={CHART_HEIGHT}
                      stroke={colors.textMuted}
                      strokeWidth={1}
                    />
                    <Circle
                      cx={scrubPoint.x}
                      cy={scrubPoint.y}
                      r={5}
                      fill={stroke}
                      stroke={colors.surface}
                      strokeWidth={2}
                    />
                  </>
                ) : null}
              </Svg>
            ) : (
              <View style={styles.center}>
                <Text style={styles.errorText}>No chart data</Text>
              </View>
            )}
          </View>

          <View style={styles.xAxis}>
            {xTicks.map((tick) => (
              <Text
                key={`${tick.x}-${tick.label}`}
                style={[
                  styles.xLabel,
                  tick.align === 'left' && styles.xLabelLeft,
                  tick.align === 'right' && styles.xLabelRight,
                  tick.align === 'center' && {
                    left: tick.x,
                    transform: [{ translateX: -28 }],
                  },
                ]}
              >
                {tick.label}
              </Text>
            ))}
          </View>
        </View>

        <View style={styles.yAxis}>
          {geometry
            ? yTicks.map((tick) => {
                const span = geometry.max - geometry.min || 1;
                const y =
                  PAD_Y +
                  (1 - (tick - geometry.min) / span) *
                    (CHART_HEIGHT - PAD_Y * 2);
                return (
                  <Text
                    key={`y-${tick}`}
                    style={[styles.yLabel, { top: y - 7 }]}
                  >
                    {formatAxisPrice(tick)}
                  </Text>
                );
              })
            : null}
        </View>
      </View>

      <View style={styles.ranges}>
        {RANGES.map((item) => {
          const active = item.key === range;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                setScrubIndex(null);
                setRange(item.key);
              }}
              style={({ pressed }) => [
                styles.rangeBtn,
                active && styles.rangeBtnActive,
                pressed && styles.pressed,
              ]}
              testID={`${testID}-range-${item.key}`}
            >
              <Text
                style={[styles.rangeText, active && styles.rangeTextActive]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: space.lg,
    marginBottom: space.md,
  },
  header: {
    marginBottom: space.md,
  },
  headerInset: {
    paddingRight: 72,
  },
  price: {
    fontFamily: fonts.monoBold,
    fontSize: 28,
    color: colors.text,
  },
  change: {
    fontFamily: fonts.mono,
    fontSize: 13,
    marginTop: 4,
  },
  compareTo: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 4,
    alignSelf: 'stretch',
  },
  scrubDate: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 4,
  },
  chartRow: {
    flexDirection: 'row',
    marginBottom: space.md,
  },
  plotColumn: {
    flex: 1,
    minWidth: 0,
  },
  chartBox: {
    height: CHART_HEIGHT,
  },
  xAxis: {
    height: X_AXIS_HEIGHT,
    marginTop: 4,
    position: 'relative',
  },
  xLabel: {
    position: 'absolute',
    top: 0,
    width: 56,
    fontFamily: fonts.mono,
    fontSize: 10,
    color: colors.textDim,
  },
  xLabelLeft: {
    left: 0,
    textAlign: 'left',
  },
  xLabelRight: {
    right: 0,
    textAlign: 'right',
    width: 64,
  },
  yAxis: {
    width: Y_AXIS_WIDTH,
    height: CHART_HEIGHT,
    marginLeft: 6,
    position: 'relative',
  },
  yLabel: {
    position: 'absolute',
    right: 0,
    fontFamily: fonts.mono,
    fontSize: 10,
    color: colors.textDim,
    textAlign: 'right',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textDim,
    textAlign: 'center',
  },
  ranges: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  rangeBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: radius.sm,
  },
  rangeBtnActive: {
    backgroundColor: colors.primaryMuted,
  },
  rangeText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textDim,
  },
  rangeTextActive: {
    color: colors.primary,
  },
  pressed: {
    opacity: 0.75,
  },
});
