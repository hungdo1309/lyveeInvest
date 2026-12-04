import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors, fonts } from '../theme/colors';
import type { HoldingSlice } from '../portfolio/types';
import { formatMoney } from '../portfolio/math';

type Props = {
  slices: HoldingSlice[];
  total: number;
  currency?: string;
  size?: number;
};

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function donutPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startAngle: number,
  endAngle: number,
): string {
  const sweep = Math.max(0, Math.min(359.999, endAngle - startAngle));
  const end = startAngle + sweep;
  const large = sweep > 180 ? 1 : 0;
  const o1 = polar(cx, cy, rOuter, startAngle);
  const o2 = polar(cx, cy, rOuter, end);
  const i1 = polar(cx, cy, rInner, end);
  const i2 = polar(cx, cy, rInner, startAngle);
  return [
    `M ${o1.x} ${o1.y}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${o2.x} ${o2.y}`,
    `L ${i1.x} ${i1.y}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${i2.x} ${i2.y}`,
    'Z',
  ].join(' ');
}

export function PortfolioDonut({
  slices,
  total,
  currency = 'USD',
  size = 220,
}: Props) {
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = size * 0.42;
  const rInner = size * 0.28;
  const count = slices.filter((s) => s.value > 0).length;

  let angle = 0;
  const paths =
    total <= 0
      ? [
          <Path
            key="empty"
            d={donutPath(cx, cy, rOuter, rInner, 0, 359.999)}
            fill={colors.border}
          />,
        ]
      : slices
          .filter((s) => s.value > 0)
          .map((slice) => {
            const sweep = slice.weight * 360;
            const start = angle;
            const end = angle + sweep;
            angle = end;
            return (
              <Path
                key={slice.id}
                d={donutPath(cx, cy, rOuter, rInner, start, end)}
                fill={slice.color}
              />
            );
          });

  return (
    <View style={styles.wrap} testID="portfolio-donut">
      <Svg width={size} height={size}>
        {paths}
      </Svg>
      <View style={[styles.center, { width: size * 0.48, height: size * 0.48 }]}>
        <Text style={styles.centerLabel}>Total value</Text>
        <Text style={styles.centerValue}>{formatMoney(total, currency)}</Text>
        <Text style={styles.centerMeta}>
          {count} holding{count === 1 ? '' : 's'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerLabel: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
  },
  centerValue: {
    fontFamily: fonts.displayBold,
    fontSize: 22,
    color: colors.text,
    marginTop: 2,
  },
  centerMeta: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
});
