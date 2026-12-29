import { useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TAB_IDS } from './tabIds';
import type { TabId } from './tabIds';

interface DataTabsProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  panels: Record<TabId, ReactNode>;
}

/**
 * Bottom tab strip (SPEC §7 layout): Positions | Ingresses | Provenance.
 * ARIA tabs pattern with roving tabindex and arrow/Home/End navigation; only
 * the active panel is mounted.
 */
export function DataTabs({ activeTab, onTabChange, panels }: DataTabsProps) {
  const { t } = useTranslation();
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    positions: null,
    ingresses: null,
    provenance: null,
  });

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = TAB_IDS.indexOf(activeTab);
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TAB_IDS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TAB_IDS.length) % TAB_IDS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TAB_IDS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = TAB_IDS[nextIndex];
    if (!nextTab) return;
    onTabChange(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  return (
    <section
      aria-label={t('tabs.label')}
      className="mt-6 rounded-2xl border border-night-700 bg-night-900/70 shadow-2xl shadow-night-950/60"
    >
      <div
        role="tablist"
        aria-label={t('tabs.label')}
        onKeyDown={handleKeyDown}
        className="flex flex-wrap gap-1 border-b border-night-700 px-2 pt-2 sm:px-4"
      >
        {TAB_IDS.map((id) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              ref={(element) => {
                tabRefs.current[id] = element;
              }}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={active}
              aria-controls={`tab-panel-${id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => onTabChange(id)}
              className={
                active
                  ? '-mb-px rounded-t-lg border border-b-0 border-night-700 bg-night-900 px-4 py-2 text-sm font-semibold text-gold-200'
                  : 'rounded-t-lg px-4 py-2 text-sm text-night-300 hover:text-gold-200'
              }
            >
              {t(`tabs.${id}`)}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`tab-panel-${activeTab}`}
        aria-labelledby={`tab-${activeTab}`}
        tabIndex={0}
        className="p-3 sm:p-4"
      >
        {panels[activeTab]}
      </div>
    </section>
  );
}
