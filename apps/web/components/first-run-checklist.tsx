'use client';

import Link from 'next/link';
import { useSession } from '@/lib/session';
import { usePersistentState } from '@/lib/use-persistent-state';
import { useT } from '@/lib/i18n';
import { ProgressBar } from '@/components/ui';

/**
 * Wave AG6 — first-run checklist. Novice-first onboarding: four concrete
 * first tasks with pictograms, a progress bar and per-user persistence.
 * Completion is honest: an item is "done" when the user tapped through to
 * the destination (a visit marker, not a verified server-side action) —
 * the checklist is a guide, not a claims ledger. Dismissal is sticky per
 * user and the card disappears once every item is done.
 */

interface ChecklistItem {
  id: string;
  href: string;
  icon: string;
  labelKey: 'firstRun.itemFarm' | 'firstRun.itemWeather' | 'firstRun.itemMarket' | 'firstRun.itemLesson';
}

const ITEMS: ChecklistItem[] = [
  { id: 'farm', href: '/farms', icon: '🌱', labelKey: 'firstRun.itemFarm' },
  { id: 'weather', href: '/agronomy', icon: '🌿', labelKey: 'firstRun.itemWeather' },
  { id: 'market', href: '/marketplace', icon: '🧺', labelKey: 'firstRun.itemMarket' },
  { id: 'lesson', href: '/learning', icon: '📚', labelKey: 'firstRun.itemLesson' }
];

interface ChecklistState {
  done: string[];
  dismissed: boolean;
}

const EMPTY: ChecklistState = { done: [], dismissed: false };

export function FirstRunChecklist() {
  const { t } = useT();
  const { userId } = useSession();
  const [state, setState, hydrated] = usePersistentState<ChecklistState>(
    `agric.firstRun.${userId}`,
    EMPTY
  );

  // Before hydration we cannot know whether to show — render nothing to
  // avoid a flash-then-hide on returning users.
  if (!hydrated) return null;
  const doneCount = ITEMS.filter((item) => state.done.includes(item.id)).length;
  if (state.dismissed || doneCount === ITEMS.length) return null;

  const markDone = (id: string) => {
    setState((current) =>
      current.done.includes(id) ? current : { ...current, done: [...current.done, id] }
    );
  };

  return (
    <section className="card" aria-label={t('firstRun.title')}>
      <div className="cluster" style={{ justifyContent: 'space-between' }}>
        <div>
          <h3>{t('firstRun.title')}</h3>
          <p className="small muted">{t('firstRun.subtitle')}</p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => setState((current) => ({ ...current, dismissed: true }))}
        >
          {t('firstRun.hide')}
        </button>
      </div>
      <ProgressBar
        value={Math.round((doneCount / ITEMS.length) * 100)}
        label={t('firstRun.progress', { done: doneCount, total: ITEMS.length })}
      />
      <ul className="checklist">
        {ITEMS.map((item) => {
          const isDone = state.done.includes(item.id);
          return (
            <li key={item.id}>
              {isDone ? (
                <span className="checklist-item is-done">
                  <span aria-hidden="true">✅</span>
                  <s>{t(item.labelKey)}</s>
                  <span className="small muted">{t('firstRun.done')}</span>
                </span>
              ) : (
                <Link className="checklist-item" href={item.href} onClick={() => markDone(item.id)}>
                  <span aria-hidden="true">{item.icon}</span>
                  {t(item.labelKey)}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
