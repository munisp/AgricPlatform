import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Muted, SectionCard, tokens } from '../screens/ui';

/**
 * Wave AG6 — first-run checklist (mobile twin of the web checklist).
 * Four concrete first tasks with pictograms, per-user persistence in
 * AsyncStorage. Completion is honest: an item is "done" when the user
 * tapped through to the destination (a visit marker, not a verified
 * server-side action). Dismissal is sticky; the card self-hides once every
 * item is done.
 */

export interface FirstRunItem {
  id: string;
  icon: string;
  label: string;
  onOpen: () => void;
}

interface ChecklistState {
  done: string[];
  dismissed: boolean;
}

const EMPTY: ChecklistState = { done: [], dismissed: false };

export function FirstRunCard({ userId, items }: { userId: string; items: FirstRunItem[] }) {
  const storageKey = `agric.firstRun.${userId}`;
  const [state, setState] = useState<ChecklistState>(EMPTY);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(storageKey)
      .then((raw) => {
        if (cancelled || raw == null) return;
        try {
          const parsed = JSON.parse(raw) as ChecklistState;
          setState({
            done: Array.isArray(parsed.done) ? parsed.done : [],
            dismissed: parsed.dismissed === true
          });
        } catch {
          // Corrupt payload — start fresh.
        }
      })
      .catch(() => undefined) // storage unavailable — degrade silently
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, [storageKey]);

  const persist = useCallback(
    (next: ChecklistState) => {
      setState(next);
      void AsyncStorage.setItem(storageKey, JSON.stringify(next)).catch(() => undefined);
    },
    [storageKey]
  );

  if (!hydrated || items.length === 0) return null;
  const doneCount = items.filter((item) => state.done.includes(item.id)).length;
  if (state.dismissed || doneCount === items.length) return null;

  return (
    <SectionCard kicker="Start here" title={`${doneCount} of ${items.length} done`}>
      {items.map((item) => {
        const isDone = state.done.includes(item.id);
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            disabled={isDone}
            onPress={() => {
              if (!state.done.includes(item.id)) {
                persist({ ...state, done: [...state.done, item.id] });
              }
              item.onOpen();
            }}
            style={({ pressed }) => [styles.row, pressed && !isDone ? styles.rowPressed : null]}
          >
            <Text style={styles.rowIcon} accessibilityElementsHidden importantForAccessibility="no">
              {isDone ? '✅' : item.icon}
            </Text>
            <Text style={[styles.rowLabel, isDone ? styles.rowLabelDone : null]}>{item.label}</Text>
            {isDone ? <Muted>done</Muted> : null}
          </Pressable>
        );
      })}
      <Pressable
        accessibilityRole="button"
        onPress={() => persist({ ...state, dismissed: true })}
        style={styles.hideButton}
      >
        <Text style={styles.hideLabel}>Hide this list</Text>
      </Pressable>
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tokens.spacing[2],
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: tokens.colors.line,
    borderRadius: tokens.radius.s,
    marginBottom: tokens.spacing[2],
    backgroundColor: tokens.colors.card
  },
  rowPressed: { backgroundColor: tokens.colors.green100 },
  rowIcon: { fontSize: 20 },
  rowLabel: { flex: 1, fontSize: tokens.type.sm, fontWeight: '700', color: tokens.colors.green900 },
  rowLabelDone: { textDecorationLine: 'line-through', color: tokens.colors.inkMute },
  hideButton: { alignSelf: 'flex-start', paddingVertical: 6 },
  hideLabel: { fontSize: tokens.type.sm, color: tokens.colors.inkMute }
});
