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

const CHART_HEIGHT = 180;
const Y_AXIS_WIDTH = 52;
const X_AXIS_HEIGHT = 22;
const PAD_Y = 10;

type ChartPoint = { t: number; close: number };
type Coord = { x: number; y: number; t: number; close: number };

type Props = {
  ticker: string;
  /** Live quote from the analyze snapshot. */
  currentPrice: number | null;
  refreshToken?: number;
  /** Parent can disable ScrollView while scrubbing so the drag doesn't die. */
  onScrubbingChange?: (scrubbing: boolean) => void;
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

function formatScrubDate(ms: number, range: ChartRange): string {
  const d = new Date(ms);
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
  currentPrice,
  refreshToken = 0,
  onScrubbingChange,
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
    void fetchChart(ticker, range, controller.signal, {
      refresh: forceRefresh,
    })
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
  }, [ticker, range, refreshToken]);

  const series = useMemo(() => {
    if (!chart || chart.points.length < 2) return null;
    const live =
      currentPrice != null && Number.isFinite(currentPrice)
        ? currentPrice
        : null;
    return live != null
      ? [...chart.points, { t: Date.now(), close: live }]
      : chart.points;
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
  const liveClose = series?.[series.length - 1]?.close ?? null;
  const displayClose = scrubPoint?.close ?? liveClose;
  const change =
    displayClose != null && baseline != null && baseline !== 0
      ? displayClose - baseline
      : null;
  const changePct =
    change != null && baseline != null && baseline !== 0
      ? (change / baseline) * 100
      : null;
  const up = (change ?? 0) >= 0;
  // Chart color follows the live range result, not the scrubbed point.
  const liveUp =
    liveClose != null && baseline != null ? liveClose - baseline >= 0 : up;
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
  const changeLabel =
    change != null && changePct != null
      ? `${up ? '+' : ''}${change.toFixed(2)} (${up ? '+' : ''}${changePct.toFixed(2)}%)`
      : ' ';
  const scrubDateLabel =
    scrubPoint != null ? formatScrubDate(scrubPoint.t, range) : null;

  return (
    <View style={styles.card} testID="price-chart">
      <View style={styles.header}>
        <Text style={styles.price}>{priceLabel}</Text>
        <Text
          style={[
            styles.change,
            { color: up ? colors.primary : colors.risk },
          ]}
        >
          {changeLabel}
        </Text>
        {scrubDateLabel ? (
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
                  <LinearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">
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
                <Path d={geometry.area} fill="url(#chartFill)" />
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
              testID={`chart-range-${item.key}`}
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
