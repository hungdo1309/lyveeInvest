import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius, space } from '../theme/colors';
import type { AnalyzeResponse, HorizonComposite, ScoreBlock } from '../api/types';
import { scoreColor, verdictColor } from '../utils/scoreColor';
import { scoreFullName } from '../utils/labels';

type Props = {
  data: AnalyzeResponse;
};

function mutedFor(verdict: string): string {
  if (verdict.includes('BUY')) return colors.primaryMuted;
  if (verdict === 'HOLD') return colors.warningMuted;
  return colors.riskMuted;
}

function HorizonVerdict({
  title,
  hint,
  block,
  testID,
}: {
  title: string;
  hint: string;
  block: HorizonComposite;
  testID: string;
}) {
  const color = verdictColor(block.verdict);
  return (
    <View
      style={[styles.horizonCard, { backgroundColor: mutedFor(block.verdict), borderColor: color }]}
      testID={testID}
    >
      <Text style={styles.horizonTitle}>{title}</Text>
      <Text style={styles.horizonHint}>{hint}</Text>
      <Text style={[styles.horizonVerdict, { color }]}>{block.verdict}</Text>
      <Text style={styles.horizonScore}>
        {block.score.toFixed(1)}
        <Text style={styles.horizonOver}> / 10</Text>
      </Text>
      <Text style={styles.horizonBlurb}>{block.blurb}</Text>
    </View>
  );
}

function PillarRow({ block }: { block: ScoreBlock }) {
  return (
    <View style={styles.pillarRow}>
      <View style={styles.pillarNameCol}>
        <Text style={styles.pillarName}>{scoreFullName(block.label)}</Text>
        <Text style={styles.pillarCode}>{block.label}</Text>
      </View>
      <Text style={[styles.pillarScore, { color: scoreColor(block.label, block.short_term) }]}>
        {block.short_term.toFixed(1)}
      </Text>
      <Text style={[styles.pillarScore, { color: scoreColor(block.label, block.long_term) }]}>
        {block.long_term.toFixed(1)}
      </Text>
    </View>
  );
}

export function VerdictPanel({ data }: Props) {
  const { composite, scores } = data;
  const pillars = [scores.asymmetry, scores.valuation, scores.risk];

  return (
    <View style={styles.panel} testID="verdict-panel">
      <View style={styles.horizonPair}>
        <HorizonVerdict
          title="Short-term"
          hint="Near-term setup"
          block={composite.short_term}
          testID="verdict-short"
        />
        <HorizonVerdict
          title="Long-term"
          hint="Buy & hold lean"
          block={composite.long_term}
          testID="verdict-long"
        />
      </View>

      <Text style={styles.tableLabel}>Pillar scores</Text>
      <View style={styles.table}>
        <View style={styles.tableHeader}>
          <Text style={[styles.tableHeadCell, styles.tableHeadName]}>Pillar</Text>
          <Text style={styles.tableHeadCell}>Short</Text>
          <Text style={styles.tableHeadCell}>Long</Text>
        </View>
        {pillars.map((block) => (
          <PillarRow key={block.label} block={block} />
        ))}
      </View>

      <Text style={styles.formula}>
        Each horizon: (Asymmetry + Valuation + (10 − Risk)) / 3
      </Text>

      <Text style={styles.disclaimer}>
        Not investment advice · Rule-based scores for research only · Market
        data from Finnhub & Yahoo Finance
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: space.md,
  },
  horizonPair: {
    flexDirection: 'row',
    gap: space.sm,
  },
  horizonCard: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: space.md,
  },
  horizonTitle: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.text,
  },
  horizonHint: {
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.textDim,
    marginTop: 2,
    marginBottom: space.sm,
  },
  horizonVerdict: {
    fontFamily: fonts.displayBold,
    fontSize: 18,
    letterSpacing: 0.3,
    marginBottom: 4,
  },
  horizonScore: {
    fontFamily: fonts.monoBold,
    fontSize: 26,
    color: colors.text,
  },
  horizonOver: {
    fontFamily: fonts.mono,
    fontSize: 14,
    color: colors.textDim,
  },
  horizonBlurb: {
    marginTop: space.sm,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
  },
  tableLabel: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: space.sm,
  },
  table: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  tableHeadCell: {
    width: 56,
    textAlign: 'right',
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textDim,
  },
  tableHeadName: {
    flex: 1,
    width: undefined,
    textAlign: 'left',
  },
  pillarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  pillarNameCol: {
    flex: 1,
  },
  pillarName: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.text,
  },
  pillarCode: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textDim,
    marginTop: 2,
  },
  pillarScore: {
    width: 56,
    textAlign: 'right',
    fontFamily: fonts.monoBold,
    fontSize: 18,
  },
  formula: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
    lineHeight: 17,
  },
  disclaimer: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.warning,
    lineHeight: 19,
  },
});
