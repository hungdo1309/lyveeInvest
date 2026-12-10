import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fetchSnapshot, searchTickers } from '../api/client';
import type { SearchResult } from '../api/types';
import {
  exportPortfolioBackup,
  importPortfolioBackup,
} from '../portfolio/backup';
import {
  formatMoney,
  holdingValue,
} from '../portfolio/math';
import { refreshHoldingQuotes } from '../portfolio/refresh';
import {
  deleteHolding,
  loadHoldings,
  upsertHolding,
} from '../portfolio/storage';
import type { Holding, HoldingsPrefill } from '../portfolio/types';
import { colors, fonts, radius, space } from '../theme/colors';
import { sanitizeSearchQuery } from '../utils/ticker';
import { TickerSuggestions } from './TickerSuggestions';

const SEARCH_DEBOUNCE_MS = 450;
const SEARCH_MIN_CHARS = 2;
const POSITIONS_PAGE_SIZE = 5;

type Props = {
  onBack: () => void;
  onDone: () => void;
  onOpenTicker: (symbol: string) => void;
  /** Prefill from ticker results “Add / Edit holdings”. */
  initialPick?: HoldingsPrefill | null;
  onConsumedInitialPick?: () => void;
};

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function PortfolioHoldingsScreen({
  onBack,
  onDone,
  onOpenTicker,
  initialPick = null,
  onConsumedInitialPick,
}: Props) {
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState(initialPick?.symbol ?? '');
  const [selected, setSelected] = useState<SearchResult | null>(
    initialPick
      ? {
          symbol: initialPick.symbol,
          name: initialPick.name,
          exchange: null,
          type: null,
          sector: initialPick.sector,
        }
      : null,
  );
  const [editingId, setEditingId] = useState<string | null>(
    initialPick?.editingId ?? null,
  );
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [sharesText, setSharesText] = useState(
    initialPick?.shares != null ? String(initialPick.shares) : '',
  );
  const [saving, setSaving] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [positionsPage, setPositionsPage] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const searchAbort = useRef<AbortController | null>(null);
  const consumedInitial = useRef(false);

  const reloadHoldings = useCallback(async () => {
    const rows = await loadHoldings();
    setHoldings(rows);
  }, []);

  useEffect(() => {
    let alive = true;
    void loadHoldings().then((rows) => {
      if (!alive) return;
      setHoldings(rows);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!initialPick || consumedInitial.current) return;
    consumedInitial.current = true;
    setQuery(initialPick.symbol);
    setSelected({
      symbol: initialPick.symbol,
      name: initialPick.name,
      exchange: null,
      type: null,
      sector: initialPick.sector,
    });
    setEditingId(initialPick.editingId);
    setSuggestions([]);
    setSearching(false);
    setSharesText(
      initialPick.shares != null ? String(initialPick.shares) : '',
    );
    setError(null);
    onConsumedInitialPick?.();
  }, [initialPick, onConsumedInitialPick]);

  const onPullRefresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const rows = await loadHoldings();
      if (rows.length === 0) {
        setHoldings([]);
        return;
      }
      const updated = await refreshHoldingQuotes(rows, { force: true });
      setHoldings(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < SEARCH_MIN_CHARS || selected) {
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
  }, [query, selected]);

  const onChangeQuery = (value: string) => {
    setQuery(sanitizeSearchQuery(value));
    setSelected(null);
    setEditingId(null);
    setSuggestions([]);
    setError(null);
  };

  const onSelectResult = (item: SearchResult) => {
    Keyboard.dismiss();
    searchAbort.current?.abort();
    setQuery(item.symbol);
    setSelected(item);
    setEditingId(null);
    setSuggestions([]);
    setSearching(false);
    setError(null);
  };

  const clearSelection = () => {
    searchAbort.current?.abort();
    setQuery('');
    setSelected(null);
    setEditingId(null);
    setSuggestions([]);
    setSearching(false);
    setSharesText('');
    setError(null);
  };

  const onEditRow = (row: Holding) => {
    Keyboard.dismiss();
    searchAbort.current?.abort();
    setQuery(row.symbol);
    setSelected({
      symbol: row.symbol,
      name: row.name ?? row.symbol,
      exchange: null,
      type: null,
      sector: row.sector,
    });
    setEditingId(row.id);
    setSharesText(String(row.shares));
    setSuggestions([]);
    setSearching(false);
    setError(null);
  };

  const sharesValue = Number(sharesText);
  const willRemove =
    editingId != null &&
    sharesText.trim().length > 0 &&
    Number.isFinite(sharesValue) &&
    sharesValue === 0;
  // New positions require shares > 0; only edits may use 0 to remove.
  const canSubmit =
    !!selected &&
    (willRemove || (Number.isFinite(sharesValue) && sharesValue > 0));

  const onSave = async () => {
    Keyboard.dismiss();
    if (!selected) {
      setError('Pick a ticker from the search results');
      return;
    }
    const shares = Number(sharesText);

    if (editingId && Number.isFinite(shares) && shares === 0) {
      setSaving(true);
      setError(null);
      try {
        await deleteHolding(editingId);
        setHoldings((prev) => prev.filter((h) => h.id !== editingId));
        clearSelection();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not remove holding');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!Number.isFinite(shares) || shares <= 0) {
      setError(
        editingId
          ? 'Enter shares greater than 0, or 0 to remove'
          : 'Enter shares greater than 0',
      );
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const { ticker: resolved, snapshot } = await fetchSnapshot(selected.symbol);
      const editing = editingId
        ? holdings.find((h) => h.id === editingId)
        : undefined;
      const sameSymbol = holdings.find((h) => h.symbol === resolved);

      let nextRow: Holding;
      if (editing) {
        // Updating an existing row: set shares (do not add on top).
        nextRow = {
          ...editing,
          symbol: resolved,
          shares,
          price: snapshot.price,
          name: snapshot.name ?? selected.name ?? editing.name,
          currency: 'USD',
          sector: snapshot.sector ?? editing.sector,
          updatedAt: new Date().toISOString(),
        };
        if (sameSymbol && sameSymbol.id !== editing.id) {
          await deleteHolding(sameSymbol.id);
        }
      } else if (sameSymbol) {
        nextRow = {
          ...sameSymbol,
          shares: sameSymbol.shares + shares,
          price: snapshot.price,
          name: snapshot.name ?? selected.name ?? sameSymbol.name,
          currency: 'USD',
          sector: snapshot.sector ?? sameSymbol.sector,
          updatedAt: new Date().toISOString(),
        };
      } else {
        nextRow = {
          id: makeId(),
          symbol: resolved,
          name: snapshot.name ?? selected.name,
          shares,
          price: snapshot.price,
          currency: 'USD',
          sector: snapshot.sector,
          updatedAt: new Date().toISOString(),
        };
      }

      await upsertHolding(nextRow);
      setHoldings((prev) => {
        const withoutDupes = prev.filter((h) => {
          if (editing && h.id === sameSymbol?.id && sameSymbol.id !== editing.id) {
            return false;
          }
          return true;
        });
        if (editing || sameSymbol) {
          const targetId = editing?.id ?? sameSymbol!.id;
          return withoutDupes.map((h) => (h.id === targetId ? nextRow : h));
        }
        return [...withoutDupes, nextRow];
      });
      clearSelection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save holding');
    } finally {
      setSaving(false);
    }
  };

  const onRemove = (id: string) => {
    if (editingId === id) clearSelection();
    void deleteHolding(id).then(() => {
      setHoldings((prev) => prev.filter((h) => h.id !== id));
    });
  };

  const onExport = async () => {
    setBackupBusy(true);
    setError(null);
    try {
      const count = await exportPortfolioBackup();
      Alert.alert('Exported', `${count} holding${count === 1 ? '' : 's'} ready to save.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setBackupBusy(false);
    }
  };

  const runImport = async () => {
    setBackupBusy(true);
    setError(null);
    try {
      const count = await importPortfolioBackup();
      if (count === 0) return;
      await reloadHoldings();
      Alert.alert(
        'Imported',
        `Replaced portfolio with ${count} holding${count === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBackupBusy(false);
    }
  };

  const onImport = () => {
    if (holdings.length === 0) {
      void runImport();
      return;
    }
    Alert.alert(
      'Replace holdings?',
      'Importing a backup replaces your current portfolio on this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Replace', style: 'destructive', onPress: () => void runImport() },
      ],
    );
  };

  const showSuggestions =
    !selected &&
    query.trim().length >= SEARCH_MIN_CHARS &&
    (searching || suggestions.length > 0);

  const sortedHoldings = useMemo(
    () =>
      [...holdings].sort((a, b) => holdingValue(b) - holdingValue(a)),
    [holdings],
  );
  const positionsPageCount = Math.max(
    1,
    Math.ceil(sortedHoldings.length / POSITIONS_PAGE_SIZE),
  );
  const safePositionsPage = Math.min(positionsPage, positionsPageCount - 1);
  const pagedHoldings = sortedHoldings.slice(
    safePositionsPage * POSITIONS_PAGE_SIZE,
    safePositionsPage * POSITIONS_PAGE_SIZE + POSITIONS_PAGE_SIZE,
  );

  useEffect(() => {
    if (positionsPage > positionsPageCount - 1) {
      setPositionsPage(Math.max(0, positionsPageCount - 1));
    }
  }, [positionsPage, positionsPageCount]);

  return (
    <View style={styles.screen} testID="portfolio-holdings-screen">
      <View style={styles.topBar}>
        <Pressable
          onPress={onBack}
          hitSlop={10}
          style={({ pressed }) => pressed && styles.pressed}
          testID="portfolio-holdings-back"
        >
          <Text style={styles.backText}>‹ Back</Text>
        </Pressable>
        <Pressable
          onPress={onDone}
          hitSlop={10}
          style={({ pressed }) => pressed && styles.pressed}
          testID="portfolio-holdings-done"
        >
          <Text style={styles.doneText}>Done</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void onPullRefresh()}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        <Text style={styles.eyebrow}>Holdings</Text>
        <Text style={styles.title}>
          {editingId ? 'Edit position' : 'Add what you own'}
        </Text>
        <Text style={styles.lead}>
          {editingId
            ? 'Change the share count, then tap Update. Set shares to 0 to remove.'
            : 'Search a real ticker, pick a match, then enter shares.'}
        </Text>

        <View style={styles.form}>
          <View style={styles.field}>
            <Text style={styles.label}>Ticker</Text>
            <View style={styles.tickerRow}>
              <TextInput
                value={query}
                onChangeText={onChangeQuery}
                placeholder="Ticker or name"
                placeholderTextColor={colors.textDim}
                autoCapitalize="characters"
                autoCorrect={false}
                editable={!editingId}
                style={[
                  styles.input,
                  styles.tickerInput,
                  editingId ? styles.inputLocked : null,
                ]}
                testID="holding-ticker-input"
              />
              {query.length > 0 ? (
                <Pressable
                  onPress={clearSelection}
                  hitSlop={10}
                  style={styles.clearBtn}
                  testID="holding-ticker-clear"
                >
                  <Text style={styles.clearText}>✕</Text>
                </Pressable>
              ) : null}
            </View>
            {!selected && query.trim().length > 0 && query.trim().length < SEARCH_MIN_CHARS ? (
              <Text style={styles.helper}>Type at least 2 characters</Text>
            ) : null}
            {selected ? (
              <Text style={styles.selectedMeta} testID="holding-selected">
                {editingId ? 'Editing' : 'Selected'} {selected.symbol}
                {selected.name ? ` · ${selected.name}` : ''}
              </Text>
            ) : null}
            {showSuggestions ? (
              <TickerSuggestions
                results={suggestions}
                loading={searching && suggestions.length === 0}
                onSelect={onSelectResult}
              />
            ) : null}
            {!selected &&
            query.trim().length >= SEARCH_MIN_CHARS &&
            !searching &&
            suggestions.length === 0 ? (
              <Text style={styles.helper}>No matches — try another ticker</Text>
            ) : null}
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Shares</Text>
            <TextInput
              value={sharesText}
              onChangeText={setSharesText}
              placeholder="10"
              placeholderTextColor={colors.textDim}
              keyboardType="decimal-pad"
              style={styles.input}
              testID="holding-shares-input"
            />
          </View>
          <Pressable
            onPress={() => void onSave()}
            disabled={saving || !canSubmit}
            style={({ pressed }) => [
              styles.addBtn,
              willRemove && styles.removeBtn,
              pressed && styles.addBtnPressed,
              (saving || !canSubmit) && styles.addBtnDisabled,
            ]}
            testID="holding-add-button"
          >
            {saving ? (
              <ActivityIndicator
                color={willRemove ? colors.white : colors.black}
              />
            ) : (
              <Text
                style={[
                  styles.addBtnText,
                  willRemove && styles.removeBtnText,
                ]}
              >
                {willRemove
                  ? `Remove ${selected?.symbol ?? 'ticker'}`
                  : editingId
                    ? 'Update'
                    : 'Add'}
              </Text>
            )}
          </Pressable>
        </View>

        {error ? (
          <Text style={styles.error} testID="holding-add-error">
            {error}
          </Text>
        ) : null}

        <View style={styles.backupRow}>
          <Pressable
            onPress={() => void onExport()}
            disabled={backupBusy || holdings.length === 0}
            style={({ pressed }) => [
              styles.backupBtn,
              pressed && styles.pressed,
              (backupBusy || holdings.length === 0) && styles.backupBtnDisabled,
            ]}
            testID="portfolio-export"
          >
            <Text style={styles.backupBtnText}>Export backup</Text>
          </Pressable>
          <Pressable
            onPress={onImport}
            disabled={backupBusy}
            style={({ pressed }) => [
              styles.backupBtn,
              pressed && styles.pressed,
              backupBusy && styles.backupBtnDisabled,
            ]}
            testID="portfolio-import"
          >
            <Text style={styles.backupBtnText}>Import backup</Text>
          </Pressable>
        </View>
        <Text style={styles.backupHint}>
          CSV backup of symbol, name, and shares. Prices refresh from Finnhub /
          Yahoo after import.
        </Text>

        <View style={styles.listHeader}>
          <Text style={styles.listTitle}>Your positions</Text>
          {sortedHoldings.length > POSITIONS_PAGE_SIZE ? (
            <View style={styles.pageRow}>
              <Pressable
                onPress={() =>
                  setPositionsPage((page) => Math.max(0, page - 1))
                }
                disabled={safePositionsPage === 0}
                style={({ pressed }) => [
                  styles.pageBtn,
                  pressed && styles.pressed,
                  safePositionsPage === 0 && styles.pageBtnDisabled,
                ]}
                testID="positions-page-prev"
              >
                <Ionicons
                  name="chevron-back"
                  size={16}
                  color={
                    safePositionsPage === 0 ? colors.textDim : colors.primary
                  }
                />
              </Pressable>
              <Text style={styles.pageLabel} testID="positions-page-label">
                {safePositionsPage + 1} / {positionsPageCount}
              </Text>
              <Pressable
                onPress={() =>
                  setPositionsPage((page) =>
                    Math.min(positionsPageCount - 1, page + 1),
                  )
                }
                disabled={safePositionsPage >= positionsPageCount - 1}
                style={({ pressed }) => [
                  styles.pageBtn,
                  pressed && styles.pressed,
                  safePositionsPage >= positionsPageCount - 1 &&
                    styles.pageBtnDisabled,
                ]}
                testID="positions-page-next"
              >
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={
                    safePositionsPage >= positionsPageCount - 1
                      ? colors.textDim
                      : colors.primary
                  }
                />
              </Pressable>
            </View>
          ) : null}
        </View>
        {!ready ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: space.md }} />
        ) : sortedHoldings.length === 0 ? (
          <Text style={styles.empty}>No holdings yet</Text>
        ) : (
          pagedHoldings.map((row) => (
            <View
              key={row.id}
              style={[
                styles.row,
                editingId === row.id ? styles.rowEditing : null,
              ]}
              testID={`holding-row-${row.symbol}`}
            >
              <View style={styles.rowMain}>
                <Pressable
                  onPress={() => onOpenTicker(row.symbol)}
                  hitSlop={6}
                  style={({ pressed }) => pressed && styles.pressed}
                  testID={`holding-ticker-${row.symbol}`}
                >
                  <Text style={styles.rowSymbol}>{row.symbol}</Text>
                </Pressable>
                <Text style={styles.rowMeta}>
                  {row.shares} shares
                  {row.price != null ? ` · ${formatMoney(row.price, 'USD')}` : ''}
                  {row.sector ? ` · ${row.sector}` : ''}
                </Text>
                <Text style={styles.rowValue}>
                  {formatMoney(holdingValue(row), 'USD')}
                </Text>
              </View>
              <View style={styles.rowActions}>
                <Pressable
                  onPress={() => onEditRow(row)}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${row.symbol}`}
                  testID={`holding-edit-${row.symbol}`}
                >
                  <Ionicons
                    name="create-outline"
                    size={20}
                    color={colors.primary}
                  />
                </Pressable>
                <Pressable
                  onPress={() => onRemove(row.id)}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${row.symbol}`}
                  testID={`holding-remove-${row.symbol}`}
                >
                  <Ionicons
                    name="trash-outline"
                    size={20}
                    color={colors.risk}
                  />
                </Pressable>
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
  backText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 16,
    color: colors.primary,
  },
  doneText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 16,
    color: colors.primary,
  },
  pressed: {
    opacity: 0.7,
  },
  scroll: {
    paddingHorizontal: space.lg,
    paddingBottom: 56,
  },
  eyebrow: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.primary,
    letterSpacing: 1,
    marginBottom: 6,
  },
  title: {
    fontFamily: fonts.displayBold,
    fontSize: 28,
    color: colors.text,
  },
  lead: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.textMuted,
    marginTop: 6,
    marginBottom: space.xl,
  },
  form: {
    gap: space.md,
    marginBottom: space.md,
  },
  field: {
    gap: 6,
  },
  label: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.textMuted,
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: 14,
    fontFamily: fonts.mono,
    fontSize: 16,
    color: colors.text,
  },
  inputLocked: {
    opacity: 0.7,
  },
  tickerRow: {
    position: 'relative',
    justifyContent: 'center',
  },
  tickerInput: {
    paddingRight: 40,
  },
  clearBtn: {
    position: 'absolute',
    right: 12,
    height: 28,
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearText: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.textDim,
  },
  helper: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
    marginTop: 6,
  },
  selectedMeta: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.primary,
    marginTop: 8,
  },
  addBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: space.sm,
  },
  addBtnPressed: {
    opacity: 0.85,
  },
  addBtnDisabled: {
    opacity: 0.7,
  },
  addBtnText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 16,
    color: colors.black,
  },
  removeBtn: {
    backgroundColor: colors.risk,
  },
  removeBtnText: {
    color: colors.white,
  },
  error: {
    fontFamily: fonts.body,
    fontSize: 13,
    color: colors.risk,
    marginBottom: space.md,
  },
  backupRow: {
    flexDirection: 'row',
    gap: space.sm,
    marginTop: space.sm,
  },
  backupBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  backupBtnDisabled: {
    opacity: 0.5,
  },
  backupBtnText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 13,
    color: colors.text,
  },
  backupHint: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
    marginTop: space.sm,
    marginBottom: space.sm,
    lineHeight: 17,
  },
  listHeader: {
    marginTop: space.lg,
    marginBottom: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  listTitle: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.textMuted,
    flex: 1,
  },
  pageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  pageBtn: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  pageBtnDisabled: {
    opacity: 0.45,
  },
  pageLabel: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.textMuted,
    minWidth: 40,
    textAlign: 'center',
  },
  empty: {
    fontFamily: fonts.body,
    fontSize: 14,
    color: colors.textDim,
  },
  row: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: space.md,
    marginBottom: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  rowEditing: {
    borderColor: colors.primary,
  },
  rowMain: {
    flex: 1,
    gap: 2,
  },
  rowSymbol: {
    fontFamily: fonts.display,
    fontSize: 16,
    color: colors.primary,
  },
  rowMeta: {
    fontFamily: fonts.body,
    fontSize: 12,
    color: colors.textDim,
  },
  rowValue: {
    fontFamily: fonts.monoBold,
    fontSize: 14,
    color: colors.text,
    marginTop: 4,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
});
