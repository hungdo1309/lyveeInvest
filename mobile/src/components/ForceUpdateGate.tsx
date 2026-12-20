import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchAppUpdateConfig } from '../api/client';
import {
  getPlayStoreMarketUrl,
  getPlayStoreUrl,
  getStoreListingUrl,
} from '../constants/storeUrls';
import { colors, fonts, radius, space } from '../theme/colors';
import { isBelowRequiredVersion } from '../utils/appVersion';

const DEFAULT_MESSAGE =
  'A newer version of LyveeInvest is required to continue. Update the app to keep using it.';

export function ForceUpdateGate() {
  const [blocked, setBlocked] = useState(false);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [iosAppStoreId, setIosAppStoreId] = useState<string | undefined>();
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const config = await fetchAppUpdateConfig();
      if (cancelled || !config) return;

      const needsUpdate = isBelowRequiredVersion({
        minAndroidVersionCode: config.minAndroidVersionCode,
        minIosBuildNumber: config.minIosBuildNumber,
        minAppVersion: config.minAppVersion,
      });

      if (!needsUpdate) return;

      setMessage(
        config.message?.trim() ? config.message.trim() : DEFAULT_MESSAGE,
      );
      setIosAppStoreId(config.iosAppStoreId);
      setBlocked(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!blocked || Platform.OS !== 'android') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [blocked]);

  const openStore = async () => {
    setOpening(true);
    try {
      if (Platform.OS === 'android') {
        try {
          await Linking.openURL(getPlayStoreMarketUrl());
          return;
        } catch {
          await Linking.openURL(getPlayStoreUrl());
          return;
        }
      }

      const url = getStoreListingUrl(iosAppStoreId);
      if (url) {
        await Linking.openURL(url);
        return;
      }

      await Linking.openURL('https://apps.apple.com/search?term=LyveeInvest');
    } finally {
      setOpening(false);
    }
  };

  if (!blocked) return null;

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        /* hard block — ignore */
      }}
      testID="force-update-gate"
    >
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.body}>
          <Text style={styles.title}>Update required</Text>
          <Text style={styles.message}>{message}</Text>
          <Pressable
            onPress={() => void openStore()}
            disabled={opening}
            style={({ pressed }) => [
              styles.button,
              pressed && styles.buttonPressed,
              opening && styles.buttonDisabled,
            ]}
            testID="force-update-button"
          >
            {opening ? (
              <ActivityIndicator color={colors.black} />
            ) : (
              <Text style={styles.buttonText}>Update</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  body: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    gap: space.md,
  },
  title: {
    fontFamily: fonts.displayBold,
    fontSize: 28,
    color: colors.text,
  },
  message: {
    fontFamily: fonts.body,
    fontSize: 16,
    lineHeight: 24,
    color: colors.textMuted,
    marginBottom: space.sm,
  },
  button: {
    alignSelf: 'stretch',
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  buttonPressed: {
    opacity: 0.85,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 16,
    color: colors.black,
  },
});
