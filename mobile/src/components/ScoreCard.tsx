import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius, space } from '../theme/colors';
import type { MetricRow, ScoreBlock } from '../api/types';
import { scoreColor } from '../utils/scoreColor';
import { expandMetricLabel, scoreFullName } from '../utils/labels';

type Props = {
  index: string;
  block: ScoreBlock;
};

function HorizonScore({
  label,
  hint,
  score,
  tone,
}: {
  label: string;
  hint: string;
  score: number;
  tone: string;
}) {
  const safe = Number.isFinite(score) ? score : 5;
  return (
    <View style={[styles.horizonCell, { borderColor: tone }]}>
      <Text style={styles.horizonLabel}>{label}</Text>
      <Text style={styles.horizonHint}>{hint}</Text>
      <Text style={[styles.horizonValue, { color: tone }]}>{safe.toFixed(1)}</Text>
      <Text style={[styles.horizonMax, { color: tone }]}>/10</Text>
    </View>
  );
}

function horizonTags(metric: MetricRow): string[] {
  const tags: string[] = [];
  const horizons = metric.horizons ?? ['short', 'long'];
  if (horizons.includes('short')) tags.push('Short');
  if (horizons.includes('long')) tags.push('Long');
  return tags;
}

function MetricItem({ metric }: { metric: MetricRow }) {
  const tags = horizonTags(metric);
  return (
    <View style={styles.metricRow}>
      <View style={styles.metricMain}>
        {tags.length > 0 ? (
          <View style={styles.tagRow}>
            {tags.map((tag) => (
              <Text key={tag} style={styles.tag}>
                {tag}
              </Text>
            ))}
          </View>
        ) : null}
        <Text style={styles.metricLabel}>{expandMetricLabel(metric.label)}</Text>
        <Text style={styles.metricRaw}>{metric.value}</Text>
      </View>
      {metric.component != null ? (
        <View style={styles.componentBox}>
          <Text style={styles.componentLabel}>Score</Text>
          <Text style={styles.componentValue}>{metric.component.toFixed(1)}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function ScoreCard({ index, block }: Props) {
  const shortScore = Number.isFinite(block.short_term) ? block.short_term : block.score;
  const longScore = Number.isFinite(block.long_term) ? block.long_term : block.score;
  const shortTone = scoreColor(block.label, shortScore);
  const longTone = scoreColor(block.label, longScore);

  return (
    <View style={styles.card} testID={`score-card-${block.label}`}>
      <View style={styles.header}>
        <Text style={styles.index}>{index}</Text>
        <Text style={styles.title}>{scoreFullName(block.label)}</Text>
        <Text style={styles.code}>{block.label}</Text>
      </View>

      <Text style={styles.description}>{block.description}</Text>

      <View style={styles.horizonRow} testID={`score-horizons-${block.label}`}>
        <HorizonScore
          label="Short-term"
          hint="Near-term setup"
          score={shortScore}
          tone={shortTone}
        />
        <HorizonScore
          label="Long-term"
          hint="Buy & hold lean"
          score={longScore}
          tone={longTone}
        />
      </View>

      <Text style={styles.componentsHeading}>Components</Text>
      <View style={styles.metrics}>
        {block.metrics.length === 0 ? (
          <Text style={styles.emptyMetrics}>No metrics available</Text>
        ) : (
          block.metrics.map((metric) => (
            <MetricItem key={metric.label} metric={metric} />
          ))
        )}
      </View>

      <View style={styles.whyBox}>
        <Text style={styles.whyLabel}>Why these scores</Text>
        <Text style={styles.why}>{block.why}</Text>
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
    marginBottom: space.sm,
  },
  index: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.primary,
    letterSpacing: 1,
    marginBottom: 4,
  },
  title: {
    fontFamily: fonts.display,
    fontSize: 20,
    color: colors.text,
  },
  code: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textDim,
    marginTop: 2,
  },
  description: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
    lineHeight: 19,
    marginBottom: space.md,
  },
  horizonRow: {
    flexDirection: 'row',
    gap: space.sm,
    marginBottom: space.lg,
  },
  horizonCell: {
    flex: 1,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
  },
  horizonLabel: {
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
  horizonValue: {
    fontFamily: fonts.monoBold,
    fontSize: 28,
  },
  horizonMax: {
    fontFamily: fonts.mono,
    fontSize: 12,
    marginTop: 2,
  },
  componentsHeading: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.textMuted,
    marginBottom: space.sm,
  },
  metrics: {
    gap: space.sm,
  },
  emptyMetrics: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textDim,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surfaceElevated,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  metricMain: {
    flex: 1,
    gap: 4,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tag: {
    fontFamily: fonts.bodyMedium,
    fontSize: 10,
    color: colors.primary,
    backgroundColor: colors.primaryMuted,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  metricLabel: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
    lineHeight: 18,
  },
  metricRaw: {
    fontFamily: fonts.monoBold,
    fontSize: 14,
    color: colors.text,
  },
  componentBox: {
    alignItems: 'flex-end',
    minWidth: 52,
  },
  componentLabel: {
    fontFamily: fonts.body,
    fontSize: 10,
    color: colors.textDim,
    marginBottom: 2,
  },
  componentValue: {
    fontFamily: fonts.monoBold,
    fontSize: 18,
    color: colors.text,
  },
  whyBox: {
    marginTop: space.lg,
    paddingTop: space.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  whyLabel: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textDim,
    marginBottom: 6,
  },
  why: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.textMuted,
    lineHeight: 19,
  },
});
