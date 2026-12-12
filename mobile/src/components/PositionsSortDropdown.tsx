import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import {
  POSITIONS_SORT_KEYS,
  positionsSortLabel,
  positionsSortMenuLabel,
  type PositionsSortDir,
  type PositionsSortKey,
} from '../portfolio/positionsSort';
import { colors, fonts, radius } from '../theme/colors';

type Props = {
  sortKey: PositionsSortKey;
  sortDir: PositionsSortDir;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (key: PositionsSortKey) => void;
  testID?: string;
};

export function PositionsSortDropdown({
  sortKey,
  sortDir,
  open,
  onOpenChange,
  onSelect,
  testID = 'positions-sort',
}: Props) {
  return (
    <View style={styles.sortWrap}>
      <Pressable
        onPress={() => onOpenChange(!open)}
        style={({ pressed }) => [styles.sortTrigger, pressed && styles.pressed]}
        testID={testID}
      >
        <MaterialIcons name="sort" size={15} color={colors.textMuted} />
        <Text style={styles.sortTriggerText} numberOfLines={1}>
          {positionsSortLabel(sortKey, sortDir)}
        </Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={14}
          color={colors.textMuted}
        />
      </Pressable>
      {open ? (
        <View style={styles.sortMenu}>
          {POSITIONS_SORT_KEYS.map((opt) => {
            const active = opt.key === sortKey;
            return (
              <Pressable
                key={opt.key}
                onPress={() => onSelect(opt.key)}
                style={({ pressed }) => [
                  styles.sortOption,
                  active && styles.sortOptionActive,
                  pressed && styles.pressed,
                ]}
                testID={`${testID}-${opt.key}`}
              >
                <Text
                  style={[
                    styles.sortOptionText,
                    active && styles.sortOptionTextActive,
                  ]}
                >
                  {positionsSortMenuLabel(opt.key, sortDir, active)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sortWrap: {
    position: 'relative',
    flexShrink: 0,
    zIndex: 3,
  },
  sortTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingLeft: 6,
    paddingRight: 6,
    paddingVertical: 7,
    maxWidth: 124,
  },
  sortTriggerText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11,
    color: colors.textMuted,
  },
  sortMenu: {
    position: 'absolute',
    top: '100%',
    left: 0,
    marginTop: 4,
    minWidth: 140,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    overflow: 'hidden',
    zIndex: 20,
    elevation: 8,
  },
  sortOption: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sortOptionActive: {
    backgroundColor: colors.surface,
  },
  sortOptionText: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.text,
  },
  sortOptionTextActive: {
    fontFamily: fonts.bodyMedium,
    color: colors.primary,
  },
  pressed: {
    opacity: 0.75,
  },
});
