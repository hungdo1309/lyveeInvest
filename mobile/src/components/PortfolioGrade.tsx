import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { analyzeTicker } from '../api/client';
import { holdingValue } from '../portfolio/math';
import type { Holding } from '../portfolio/types';
import { colors, fonts, radius } from '../theme/colors';
import { verdictColor } from '../utils/scoreColor';

type Props = {
  holdings: Holding[];
  refreshToken?: number;
};

type Grade = {
  short: number;
  long: number;
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Map the 0–10 composite onto letter grades with +/-. */
export function scoreToLetter(score: number): string {
  if (score >= 9.7) return 'A+';
  if (score >= 9.3) return 'A';
  if (score >= 9.0) return 'A-';
  if (score >= 8.3) return 'B+';
  if (score >= 7.7) return 'B';
  if (score >= 7.0) return 'B-';
  if (score >= 6.3) return 'C+';
  if (score >= 5.7) return 'C';
  if (score >= 5.0) return 'C-';
  if (score >= 4.3) return 'D+';
  if (score >= 3.7) return 'D';
  if (score >= 3.0) return 'D-';
  return 'F';
}

function mutedFor(score: number): string {
  if (score >= 7.0) return colors.primaryMuted;
  if (score >= 5.0) return colors.warningMuted;
  return colors.riskMuted;
}

function toneFor(score: number): string {
  if (score >= 7.0) return verdictColor('BUY');
  if (score >= 5.0) return verdictColor('HOLD');
  return verdictColor('AVOID');
}

export function PortfolioGrade({ holdings, refreshToken = 0 }: Props) {
  const [grade, setGrade] = useState<Grade | null>(null);
  const [loading, setLoading] = useState(true);

  const signature = useMemo(
    () =>
      holdings
        .map((row) => `${row.symbol.toUpperCase()}:${row.shares}`)
        .sort()
        .join('|'),
    [holdings],
  );

  const seenRefresh = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const forceRefresh =
      seenRefresh.current !== null && seenRefresh.current !== refreshToken;
    seenRefresh.current = refreshToken;

    const legs = holdings
      .map((row) => ({
        symbol: row.symbol.trim().toUpperCase(),
        value: holdingValue(row),
      }))
      .filter((row) => row.symbol && row.value > 0)
      .slice(0, 40);

    if (legs.length === 0) {
      setGrade(null);
      setLoading(false);
      return () => {
        alive = false;
        controller.abort();
      };
    }

    setLoading(true);
    void (async () => {
      const rows = await Promise.all(
        legs.map(async (leg) => {
          try {
            const data = await analyzeTicker(leg.symbol, controller.signal, {
              refresh: forceRefresh,
            });
            return {
              value: leg.value,
              short: data.composite.short_term.score,
              long: data.composite.long_term.score,
            };
          } catch {
            return null;
          }
        }),
      );
      if (!alive) return;
      let weight = 0;
      let shortSum = 0;
      let longSum = 0;
      let scored = 0;
      for (const row of rows) {
        if (row == null) continue;
        weight += row.value;
        shortSum += row.short * row.value;
        longSum += row.long * row.value;
        scored += 1;
      }
      if (weight <= 0 || scored === 0) {
        setGrade(null);
      } else {
        setGrade({
          short: round1(shortSum / weight),
          long: round1(longSum / weight),
        });
      }
      setLoading(false);
    })();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [signature, refreshToken, holdings]);

  if (loading) {
    return (
      <View style={styles.corner} testID="portfolio-grade-loading">
        <ActivityIndicator color={colors.primary} size="small" />
      </View>
    );
  }

  if (grade == null) return null;

  const cards = [
    { key: 'short', label: 'Short-term', score: grade.short },
    { key: 'long', label: 'Long-term', score: grade.long },
  ] as const;

  return (
    <View style={styles.corner} testID="portfolio-grade">
      <Text style={styles.heading}>Grade</Text>
      {cards.map((card) => {
        const color = toneFor(card.score);
        return (
          <View
            key={card.key}
            style={[
              styles.badge,
              {
                backgroundColor: mutedFor(card.score),
                borderColor: color,
              },
            ]}
            testID={`portfolio-grade-${card.key}`}
          >
            <Text style={styles.label}>{card.label}</Text>
            <Text style={[styles.letter, { color }]}>
              {scoreToLetter(card.score)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  corner: {
    position: 'absolute',
    top: 10,
    left: 10,
    zIndex: 2,
    gap: 6,
    alignItems: 'center',
  },
  heading: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.textMuted,
    marginBottom: 2,
    textAlign: 'center',
  },
  badge: {
    minWidth: 56,
    alignSelf: 'stretch',
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: 6,
    paddingHorizontal: 8,
    backgroundColor: colors.surface,
  },
  label: {
    fontFamily: fonts.body,
    fontSize: 10,
    color: colors.textDim,
    marginBottom: 1,
  },
  letter: {
    fontFamily: fonts.displayBold,
    fontSize: 20,
    letterSpacing: 0.3,
  },
});
