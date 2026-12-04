import React, { useCallback } from 'react';
import {
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
} from 'react-native';
import { colors, fonts, radius, space } from '../theme/colors';

type OtherApp = {
  id: string;
  name: string;
  blurb: string;
  icon: ImageSourcePropType;
  iosUrl: string;
  androidUrl: string;
  androidMarketUrl: string;
};

const OTHER_APPS: OtherApp[] = [
  {
    id: 'lyvee',
    name: 'Lyvee',
    blurb:
      'Shared household organizer — tasks, calendar, trips, documents, and expense splits.',
    icon: require('../../assets/lyvee-icon.png'),
    iosUrl: 'https://apps.apple.com/app/id6772774046',
    androidUrl: 'https://play.google.com/store/apps/details?id=com.lyvee.app',
    androidMarketUrl: 'market://details?id=com.lyvee.app',
  },
];

type Props = {
  onBack: () => void;
};

async function openStoreListing(app: OtherApp) {
  if (Platform.OS === 'ios') {
    await Linking.openURL(app.iosUrl);
    return;
  }
  if (Platform.OS === 'android') {
    try {
      await Linking.openURL(app.androidMarketUrl);
    } catch {
      await Linking.openURL(app.androidUrl);
    }
    return;
  }
  // Simulators / web-ish: prefer Play HTTPS as a generic fallback.
  await Linking.openURL(app.androidUrl);
}

export function OtherAppsScreen({ onBack }: Props) {
  const onOpen = useCallback(async (app: OtherApp) => {
    try {
      await openStoreListing(app);
    } catch {
      Alert.alert(
        'Couldn’t open store',
        'Check your connection and try again.',
      );
    }
  }, []);

  return (
    <View style={styles.screen} testID="other-apps-screen">
      <Pressable
        onPress={onBack}
        style={({ pressed }) => [styles.back, pressed && styles.backPressed]}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="Back"
        testID="other-apps-back"
      >
        <Text style={styles.backText}>‹ Back</Text>
      </Pressable>

      <Text style={styles.title}>My other apps</Text>
      <Text style={styles.subtitle}>
        More from me — tap to download on this phone’s store.
      </Text>

      <View style={styles.list}>
        {OTHER_APPS.map((app) => (
          <Pressable
            key={app.id}
            onPress={() => void onOpen(app)}
            style={({ pressed }) => [
              styles.row,
              pressed && styles.rowPressed,
            ]}
            accessibilityRole="link"
            accessibilityLabel={app.name}
            testID={`other-app-${app.id}`}
          >
            <Image
              source={app.icon}
              style={styles.icon}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
            />
            <View style={styles.rowText}>
              <Text style={styles.appName}>{app.name}</Text>
              <Text style={styles.appBlurb}>{app.blurb}</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  back: {
    alignSelf: 'flex-start',
    marginBottom: space.xl,
    paddingVertical: 4,
  },
  backPressed: {
    opacity: 0.7,
  },
  backText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 15,
    color: colors.primary,
  },
  title: {
    fontFamily: fonts.displayBold,
    fontSize: 24,
    color: colors.text,
    marginBottom: space.sm,
  },
  subtitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 21,
    color: colors.textMuted,
    marginBottom: space.xl,
  },
  list: {
    gap: space.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  rowPressed: {
    opacity: 0.75,
  },
  icon: {
    width: 56,
    height: 56,
    borderRadius: radius.md,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  appName: {
    fontFamily: fonts.display,
    fontSize: 18,
    color: colors.text,
    marginBottom: 4,
  },
  appBlurb: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.textMuted,
  },
  chevron: {
    fontFamily: fonts.bodyMedium,
    fontSize: 22,
    color: colors.primary,
  },
});
